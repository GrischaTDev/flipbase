import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import {
  normalizePurchaseLines,
  validatePurchaseMoney,
} from '../../../../../../core/models/purchase-line-input';
import { PurchaseService } from '../../../../../../core/services/purchase.service';
import { SupabaseService } from '../../../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import {
  VintedBuyerService,
  type VintedBuyerOrder,
  type VintedBuyerOrderDetail,
} from '../../../accounts/services/vinted-buyer.service';
import { vintedPurchaseDraft } from '../../models/vinted-purchase-draft';
import { VintedPurchasesComponent } from './vinted-purchases.component';

const account: MarketplaceConnection = {
  marketplace: 'vinted',
  status: 'connected',
  executionMode: 'cloud',
  connectionId: 'account-a',
  workspaceId: 'workspace',
  externalAccountId: '11',
  displayName: 'Konto A',
  capabilities: {},
  allowedActions: [],
  lastSyncedAt: null,
};
const identity = {
  orderId: '91',
  orderUuid: '91111111-1234-4321-8765-123456789012',
  conversationUuid: '01111111-1234-4321-8765-123456789012',
};
const order: VintedBuyerOrder = {
  ...identity,
  date: '2026-01-05T23:11:00.000Z',
  title: 'Jacke',
  imageUrl: 'https://images1.vinted.net/fixture/coat.webp',
  transactionId: '99',
  status: 'completed',
  statusLabel: 'Abgeschlossen',
  priceCents: 1000,
  currency: 'EUR',
  kind: 'order',
};
const detail: VintedBuyerOrderDetail = {
  ...identity,
  buyerId: '11',
  sellerId: '14',
  sellerName: 'Muster',
  items: [{ itemId: '7', title: 'Jacke', priceCents: 1000 }],
  itemsCents: 1000,
  shippingCents: 289,
  feeCents: 120,
  totalCents: 1409,
  currency: 'EUR',
  completedAt: '2026-01-20T11:00:00.000Z',
  canceledAt: null,
  suspended: false,
};

let reset: () => void;
beforeAll(async () => {
  reset = await prepareMarketplaceRendering([
    {
      type: VintedPurchasesComponent,
      path: 'src/app/features/marketplaces/vinted/purchases/components/vinted-purchases/vinted-purchases.component.ts',
    },
  ]);
});
afterAll(() => reset?.());

function render(previous = false) {
  TestBed.resetTestingModule();
  const selected = signal(account);
  const readOrders = vi.fn(async () => ({ orders: [order], hasMore: false }));
  const readOrder = vi.fn(async () => detail);
  const createPurchase = vi.fn(async () => ({
    status: 'success',
    data: { id: 'saved', workspace_id: account.workspaceId, request_id: order.orderUuid },
  }));
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn(async (key: string) => ({
      error: null,
      data:
        key === 'request_id'
          ? previous
            ? [{ id: 'saved', request_id: order.orderUuid }]
            : []
          : [{ id: 'chat', messaging_id: order.conversationUuid }],
    })),
  };
  TestBed.configureTestingModule({
    imports: [VintedPurchasesComponent],
    providers: [
      provideRouter([]),
      {
        provide: MarketplaceAccountStore,
        useValue: { selectedConnection: selected, selectionVersion: signal(1) },
      },
      {
        provide: WorkspaceService,
        useValue: {
          readContext: signal({ workspaceId: account.workspaceId }),
          canManageMarketplaceAccounts: signal(true),
        },
      },
      { provide: SupabaseService, useValue: { client: { from: () => query } } },
      { provide: PurchaseService, useValue: { createPurchase } },
      { provide: VintedBuyerService, useValue: { readOrders, readOrder } },
    ],
  });
  const fixture = TestBed.createComponent(VintedPurchasesComponent);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  return {
    fixture,
    element,
    component: fixture.componentInstance,
    selected,
    query,
    readOrders,
    readOrder,
    createPurchase,
  };
}

it('liest erst auf Wunsch und übernimmt nur den bestätigten Kauf mit echten Kosten und Kontochat', async () => {
  const { fixture, component, element, readOrders, query, createPurchase } = render();
  expect(readOrders).not.toHaveBeenCalled();
  await component.load();
  fixture.detectChanges();
  expect(readOrders).toHaveBeenCalledWith(account, 1);
  expect(query.eq).toHaveBeenCalledWith('connection_id', account.connectionId);
  expect(query.eq).toHaveBeenCalledWith('workspace_id', account.workspaceId);
  const grid = element.querySelector('ul[aria-label="Vinted-Käufe"]')!;
  expect(grid.classList.contains('grid-cols-2')).toBe(true);
  expect(grid.classList.contains('lg:grid-cols-4')).toBe(true);
  expect(grid.querySelector('span[title="Jacke"]')?.classList.contains('line-clamp-2')).toBe(true);
  const photo = grid.querySelector('li app-product-thumbnail img')!;
  expect(photo.classList.contains('object-contain')).toBe(true);
  expect(photo.parentElement?.classList.contains('aspect-[3/4]')).toBe(true);
  expect(element.querySelector('a')?.getAttribute('href')).toBe(
    '/marketplaces/vinted/messages?connectionId=account-a&conversationId=chat',
  );
  element.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click();
  await vi.waitFor(() => expect(component.review()?.detail).toEqual(detail));
  fixture.detectChanges();
  const modal = element.querySelector('app-modal-shell')!;
  expect(
    modal.querySelector('[data-mobile-layout="drawer"] .fb-drawer-slide-right'),
  ).not.toBeNull();
  expect(grid.querySelector('svg[lucideChevronRight]')).toBeNull();
  expect(
    modal.querySelector('app-product-thumbnail img')?.classList.contains('object-contain'),
  ).toBe(true);
  expect(modal.textContent).toMatch(/Verkäufer\s*Muster/);
  expect(modal.textContent).toMatch(/Vinted-Bestell-ID\s*91/);
  expect(modal.textContent).toMatch(/Transaktions-ID\s*99/);
  expect(modal.textContent).toMatch(/Artikel-ID\s*7/);
  expect(createPurchase).not.toHaveBeenCalled();
  expect(element.querySelector('footer')?.textContent).toContain('Als Einkauf übernehmen');
  const submit = element.querySelector<HTMLButtonElement>('footer app-button:last-child button')!;
  submit.click();
  submit.click();
  await vi.waitFor(() => expect(component.review()).toBeNull());
  fixture.detectChanges();
  expect(createPurchase).toHaveBeenCalledOnce();
  expect(createPurchase).toHaveBeenCalledWith(
    expect.objectContaining({
      request_id: identity.orderUuid,
      seller_name: 'Muster',
      supplier_reference: 'Vinted-Transaktions-ID 99',
      notes: 'Vinted-Bestell-ID 91\nVinted-Artikel-ID 7',
      purchase_price: 10,
      purchase_date: '2026-01-06',
      initial_costs: [
        { type: 'shipping', amount: 2.89, description: 'Versandkosten' },
        { type: 'fee', amount: 1.2, description: 'Käuferschutzgebühr' },
      ],
    }),
  );
  expect(element.querySelector('a[href="/purchases/saved"]')).not.toBeNull();
});

it('behält beim Schließen während der Übernahme die Sperre und die richtige Kartenverknüpfung', async () => {
  const { component, fixture, element, createPurchase } = render();
  await component.load();
  const row = component.list()!.orders[0];
  await component.show(row);
  fixture.detectChanges();
  const save = component.save();
  fixture.detectChanges();
  const modal = element.querySelector('[role="dialog"]')!;
  expect(modal.querySelector<HTMLButtonElement>('footer button')?.disabled).toBe(true);
  modal.querySelector<HTMLButtonElement>('button[aria-label="Dialog schließen"]')!.click();
  fixture.detectChanges();
  expect(element.querySelector('[role="dialog"]')).toBeNull();
  expect(
    element.querySelector<HTMLButtonElement>('li button[aria-haspopup="dialog"]')?.disabled,
  ).toBe(true);
  await save;
  expect(createPurchase).toHaveBeenCalledOnce();
  expect(component.busy()).toBeNull();
  expect(component.list()?.orders[0]?.purchaseId).toBe('saved');
});

it('erkennt frühere Übernahmen und zeigt Erstattungen ohne neuen Einkauf', async () => {
  const { fixture, component, element, readOrders, createPurchase } = render(true);
  const refund = {
    ...order,
    orderId: '92',
    orderUuid: '22222222-1234-4321-8765-123456789012',
    conversationUuid: '33333333-1234-4321-8765-123456789012',
    status: 'failed',
    statusLabel: 'Erstattet',
  };
  readOrders
    .mockResolvedValueOnce({ orders: [order], hasMore: true })
    .mockResolvedValueOnce({ orders: [order, refund], hasMore: false });
  await component.load();
  fixture.detectChanges();
  element.querySelector<HTMLButtonElement>('ul[aria-label="Vinted-Käufe"] + div button')!.click();
  await vi.waitFor(() => expect(component.list()?.nextPage).toBeNull());
  expect(readOrders).toHaveBeenLastCalledWith(account, 2);
  fixture.detectChanges();
  expect(element.querySelectorAll('li')).toHaveLength(2);
  expect(element.textContent).toContain('Erstattet');
  expect(element.querySelector('a[href="/purchases/saved"]')).not.toBeNull();
  expect(element.querySelector('a[target="_blank"]')?.getAttribute('href')).toBe(
    'https://www.vinted.de/inbox/' + refund.conversationUuid,
  );
  await component.show(component.list()!.orders[0]);
  await component.save();
  expect(createPurchase).not.toHaveBeenCalled();
  expect(vintedPurchaseDraft(refund, { ...detail, ...refund }, '11')).toBeNull();
});

it('verwirft verspätete Antworten beim Kontowechsel und öffnet lokale Käufe ausschließlich bei Vinted', async () => {
  const { fixture, component, element, selected, readOrders, query } = render();
  const load = component.load();
  selected.set({
    ...account,
    connectionId: 'account-b',
    externalAccountId: '12',
    executionMode: 'local',
  });
  await load;
  await component.load();
  fixture.detectChanges();
  expect(readOrders).toHaveBeenCalledOnce();
  expect(query.select).not.toHaveBeenCalled();
  expect(component.list()).toBeUndefined();
  expect(element.querySelector('a')?.getAttribute('href')).toBe(
    'https://www.vinted.de/my_orders?order_type=purchased',
  );
});

it('verhindert die Übernahme nach einem Wechsel im offenen Dialog', async () => {
  const { component, selected, createPurchase } = render();
  await component.load();
  await component.show(component.list()!.orders[0]);
  expect(component.review()?.draft).toBeTruthy();
  selected.set({ ...account, connectionId: 'account-b', externalAccountId: '12' });
  await component.save();
  expect(createPurchase).not.toHaveBeenCalled();
  expect(component.review()).toBeNull();
});

it('zeigt im Paket die Artikelkennungen und nur belegte Einzelpreise', async () => {
  const { fixture, component, element, readOrder } = render();
  await component.load();
  const items = [
    { ...detail.items[0], priceCents: 801 },
    { itemId: '8', title: 'Shirt', priceCents: 199 },
  ];
  for (const [price, split] of [
    [801, true],
    [1000, false],
  ] as const) {
    readOrder.mockResolvedValueOnce({
      ...detail,
      items: [{ ...items[0], priceCents: price }, items[1]],
    });
    await component.show(component.list()!.orders[0]);
    fixture.detectChanges();
    const list = element.querySelector('ul[aria-label="Artikel im Paket"]')!;
    expect(list.textContent).toContain('Artikel-ID 7');
    expect(list.textContent).toContain('Artikel-ID 8');
    expect(/1[.,]99/.test(list.textContent!)).toBe(split);
  }
});

it('erhält belegte Artikelpreise und lässt fehlende Paketaufteilungen offen', () => {
  const bundle = {
    ...detail,
    items: [
      { ...detail.items[0], priceCents: 801 },
      { itemId: '8', title: 'Shirt', priceCents: 199 },
    ],
  };
  const split = vintedPurchaseDraft(order, bundle, '11')!;
  expect(split.purchase_lines?.map((line) => line.lineTotal)).toEqual([8.01, 1.99]);
  const grouped = vintedPurchaseDraft(
    order,
    { ...bundle, items: [detail.items[0], bundle.items[1]] },
    '11',
  )!;
  expect(grouped.purchase_lines).toEqual([
    expect.objectContaining({ lineTotal: 10, isPackage: true }),
  ]);
  for (const payload of [split, grouped]) {
    expect(payload.notes).toBe('Vinted-Bestell-ID 91\nVinted-Artikel-ID 7\nVinted-Artikel-ID 8');
    expect(normalizePurchaseLines(payload.purchase_lines!).error).toBeNull();
    expect(validatePurchaseMoney(payload)).toBeNull();
  }
});

it('speichert bei fehlender Transaktion die eindeutige Bestell-ID als Referenz', () => {
  const withoutTransaction = { ...order, transactionId: null };
  expect(vintedPurchaseDraft(withoutTransaction, detail, '11')).toMatchObject({
    request_id: order.orderUuid,
    supplier_reference: 'Vinted-Bestell-ID 91',
    seller_name: 'Muster',
    notes: 'Vinted-Artikel-ID 7',
  });
  expect(
    vintedPurchaseDraft(withoutTransaction, { ...detail, transactionId: '37' }, '11')
      ?.supplier_reference,
  ).toBe('Vinted-Transaktions-ID 37');
});

it('erlaubt laufende Käufe erst bei belegter Abbuchung genau derselben Transaktion', async () => {
  const ongoing = { ...order, status: 'in_progress', statusLabel: 'Versendet' };
  const paid = {
    ...detail,
    completedAt: null,
    paidAt: order.date,
    transactionId: order.transactionId,
  };
  const { component, fixture, element, readOrders, readOrder, createPurchase } = render();
  readOrders.mockResolvedValueOnce({ orders: [ongoing], hasMore: false });
  readOrder.mockResolvedValueOnce({ ...paid, paidAt: null }).mockResolvedValueOnce(paid);
  await component.load();
  const row = component.list()!.orders[0];
  await component.show(row);
  fixture.detectChanges();
  expect(
    element.querySelector<HTMLButtonElement>('footer app-button:last-child button')?.disabled,
  ).toBe(true);
  await component.save();
  expect(createPurchase).not.toHaveBeenCalled();
  component.review.set(null);
  await component.show(row);
  fixture.detectChanges();
  expect(
    element.querySelector<HTMLButtonElement>('footer app-button:last-child button')?.disabled,
  ).toBe(false);
  expect(createPurchase).not.toHaveBeenCalled();
  await component.save();
  expect(createPurchase).toHaveBeenCalledOnce();
  for (const changes of [
    { status: 'failed' },
    { status: 'unknown' },
    { status: 'completed' },
    { statusLabel: 'Rückzahlung läuft' },
    { statusLabel: 'Storniert' },
    { statusLabel: 'Angebot angenommen' },
    { kind: 'offer' },
    { transactionId: null },
  ])
    expect(vintedPurchaseDraft({ ...ongoing, ...changes }, paid, '11')).toBeNull();
  for (const changes of [
    { transactionId: null },
    { paidAt: 'ungültig' },
    { paidAt: '2999-01-01T10:00:00Z' },
    { canceledAt: order.date },
    { suspended: true },
  ])
    expect(vintedPurchaseDraft(ongoing, { ...paid, ...changes }, '11')).toBeNull();
  expect(() => vintedPurchaseDraft(ongoing, { ...paid, transactionId: '100' }, '11')).toThrow();
});

it('lehnt fehlende, widersprüchliche und stornierte Kaufbelege ab', () => {
  for (const changes of [
    { buyerId: '999' },
    { sellerId: '11' },
    { orderId: '8' },
    { orderUuid: '99' },
    { conversationUuid: '21' },
    { transactionId: '100' },
  ])
    expect(() => vintedPurchaseDraft(order, { ...detail, ...changes }, '11')).toThrow();
  for (const changes of [
    { totalCents: 1408 },
    { sellerName: '  ' },
    { currency: 'USD' },
    { feeCents: null },
    { items: [] },
    { suspended: true },
    { completedAt: null },
    { canceledAt: order.date },
  ])
    expect(vintedPurchaseDraft(order, { ...detail, ...changes }, '11')).toBeNull();
  expect(
    vintedPurchaseDraft({ ...order, statusLabel: 'Teilweise erstattet' }, detail, '11'),
  ).toBeNull();
});
