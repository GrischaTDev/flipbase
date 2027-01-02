import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedCloudBrowserApiService } from './vinted-cloud-browser-api.service';
import { VintedCheckoutService } from './vinted-checkout.service';
import {
  VintedBuyerService,
  VintedBuyerRateLimitError,
  type VintedBuyerItem,
} from './vinted-buyer.service';

describe('VintedBuyerService', () => {
  const account = {
    workspaceId: 'a',
    connectionId: 'c',
    externalAccountId: '42',
    status: 'connected',
    marketplace: 'vinted',
    executionMode: 'cloud',
    accountBanned: false,
  } as MarketplaceConnection;
  const response = { kind: 'orders', orders: [], hasMore: false };
  const browser = {
    listenBrowserSessionPresence: vi.fn(
      async (
        _scope: unknown,
        _dialogId: string,
        _token: string,
        ready: () => void,
        _signal: AbortSignal,
      ) => {
        ready();
      },
    ),
    open: vi.fn(),
    close: vi.fn(async () => undefined),
  };
  const fetchMock = vi.fn();
  const api = { listConnections: vi.fn() };
  let service: VintedBuyerService;
  let workspaceId: string;
  let canManage: boolean;

  beforeEach(() => {
    TestBed.resetTestingModule();
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    workspaceId = 'a';
    canManage = true;
    browser.open.mockResolvedValue('session');
    fetchMock.mockImplementation(async () => Response.json(response));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: {
            currentWorkspace: () => ({ id: workspaceId }),
            currentRole: () => 'owner',
            canManageMarketplaceAccounts: () => canManage,
          },
        },
        {
          provide: AuthService,
          useValue: {
            currentUser: () => ({ id: 'owner' }),
            session: () => ({ access_token: 'test' }),
          },
        },
        VintedCheckoutService,
        { provide: MarketplaceApiService, useValue: api },
        { provide: VintedCloudBrowserApiService, useValue: browser },
      ],
    });
    service = TestBed.inject(VintedBuyerService);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('bindet die Gebühr an den Artikel und beide Europreise der Kontovorschau', async () => {
    const item = { itemId: '44', priceCents: 1250, currency: 'EUR' } as VintedBuyerItem;
    const query = { kind: 'pricing', itemId: '44', offerCents: 1000 };
    const quote = { ...query, originalPriceCents: 1250, currency: 'EUR', totalCents: 1123 };
    const read = () => service.readOfferTotal(account, item, 1000, new AbortController().signal);
    fetchMock.mockResolvedValueOnce(Response.json(quote));
    expect(await read()).toBe(1123);
    expect(browser.open.mock.calls[0]?.[4]).toBe('vinted_preview:42:44');
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).query).toEqual(query);
    for (const change of [
      { itemId: '45' },
      { originalPriceCents: 1260 },
      { offerCents: 990 },
      { totalCents: 999 },
      { currency: 'USD' },
    ]) {
      fetchMock.mockResolvedValueOnce(Response.json({ ...quote, ...change }));
      await expect(read()).rejects.toThrow();
    }
    fetchMock.mockResolvedValueOnce(Response.json({ ...quote, totalCents: 1000 }));
    expect(await read()).toBe(1000);
  });

  it('beschränkt die Auswahl auf bestätigte Konten im aktiven Arbeitsbereich', async () => {
    api.listConnections.mockResolvedValue({
      canManage: true,
      connections: [
        account,
        { ...account, accountBanned: true },
        { ...account, workspaceId: 'b' },
        { ...account, marketplace: 'ebay' },
        { ...account, status: 'disabled' },
        { ...account, externalAccountId: null },
      ],
    });
    expect(await service.listAccounts()).toEqual([account]);
    canManage = false;
    expect(await service.listAccounts()).toEqual([]);
    await expect(service.readOrders(account, 1)).rejects.toThrow();
    canManage = true;
    await expect(service.readOrders({ ...account, executionMode: 'local' }, 1)).rejects.toThrow();
    await expect(service.readItem(account, '../4')).rejects.toThrow();
    expect(browser.open).not.toHaveBeenCalled();
  });

  it('bindet Dialog, Sitzung und Anfrage an dasselbe Konto und beendet die Präsenz', async () => {
    await expect(service.readOrders(account, 1)).resolves.toEqual({ orders: [], hasMore: false });
    const [scope, id, , , signal] = browser.listenBrowserSessionPresence.mock.calls[0];
    expect(scope).toEqual({ workspaceId: 'a', connectionId: 'c' });
    expect(browser.open).toHaveBeenCalledWith(scope, 'test', id);
    expect(fetchMock).toHaveBeenCalledWith(
      '/marketplace-browser/sessions/session/buyer',
      expect.objectContaining({
        body: JSON.stringify({
          workspaceId: 'a',
          connectionId: 'c',
          accountId: '42',
          query: { kind: 'orders', page: 1 },
        }),
      }),
    );
    expect(browser.close).toHaveBeenCalledWith(scope, 'session', 'test');
    expect(signal.aborted).toBe(true);
  });

  const item = {
    itemId: '7',
    title: 'Hose',
    priceCents: 1200,
    currency: 'EUR',
    sellerId: '33',
    available: true,
    description: null,
    images: [],
    sellerName: null,
    sellerRating: null,
    sellerReviews: null,
    shippingLabel: null,
    options: null,
    rateLimited: false,
    retryAt: null,
  };
  it('bindet den Direktabruf an Konto und Artikel und verwirft den Cache nach 30 Sekunden', async () => {
    fetchMock.mockImplementation(async () => Response.json({ kind: 'item', item }));
    const now = vi.spyOn(Date, 'now').mockReturnValue(2000);
    try {
      await service.readItem(account, '7');
      expect(browser.open).toHaveBeenCalledWith(
        expect.anything(),
        'test',
        expect.any(String),
        undefined,
        'vinted_preview:42:7',
      );
      await service.readItem(account, '7');
      expect(browser.open).toHaveBeenCalledTimes(1);
      canManage = false;
      await expect(service.readItem(account, '7')).rejects.toThrow();
      canManage = true;
      await service.readItem({ ...account, externalAccountId: '99' }, '7');
      expect(browser.open).toHaveBeenCalledTimes(2);
      now.mockReturnValue(32001);
      await service.readItem(account, '7');
      expect(browser.open).toHaveBeenCalledTimes(3);
    } finally {
      now.mockRestore();
    }
  });

  it('behält beim Zurückwechseln nur die weiterhin gültigen Daten des unbeteiligten Kontos', async () => {
    const other = { ...account, connectionId: 'd', externalAccountId: '99' };
    fetchMock.mockImplementation(async () => Response.json({ kind: 'item', item }));
    await service.readItem(account, '7');
    await service.readItem(other, '7');
    await (await service.connect(other)).close();
    await service.readItem(account, '7');
    expect(browser.open).toHaveBeenCalledTimes(3);
    await service.readItem(other, '7');
    expect(browser.open).toHaveBeenCalledTimes(4);
  });

  it('öffnet eine neue Sitzung nur auf ausdrückliche Wiederholung eines fehlgeschlagenen Kassenstarts', async () => {
    const checkout = TestBed.inject(VintedCheckoutService);
    fetchMock.mockResolvedValueOnce(
      Response.json({ code: 'checkout_navigation', error: 'Intern' }, { status: 422 }),
    );
    await expect(checkout.open(account, item)).rejects.toThrow(
      'Vinted hat die Kasse nicht geöffnet',
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 410 }));
    await expect(checkout.open(account, item)).rejects.toThrow('Die Kassensitzung ist abgelaufen');
    expect(browser.close).toHaveBeenCalledOnce();
    fetchMock.mockResolvedValueOnce(
      Response.json({ code: 'checkout_item', error: 'Intern' }, { status: 422 }),
    );
    await expect(checkout.open(account, item)).rejects.toThrow('Lade die Artikeldetails neu');
    await expect(checkout.open(account, item)).rejects.toThrow();
    expect(browser.open).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).command.kind)).toEqual([
      'open',
      'open',
      'open',
    ]);
  });

  it('öffnet eine Kasse genau einmal und wiederholt eine unklare Abbuchung nicht', async () => {
    const quote = crypto.randomUUID();
    const checkout = TestBed.inject(VintedCheckoutService);
    fetchMock.mockResolvedValueOnce(
      Response.json({
        phase: 'review',
        quote,
        delivery: 'home',
        homeLabel: 'Hauslieferung',
        pickupLabel: null,
        itemCents: 1200,
        feeCents: 130,
        shippingCents: 320,
        balanceCents: 0,
        totalCents: 1650,
        shipping: 'DHL',
        address: 'Testadresse',
        payment: 'Karte',
        choices: [],
        canPay: true,
      }),
    );
    await checkout.open(account, item);
    expect(browser.open.mock.calls[0]?.[4]).toBe('vinted_checkout:42:7');
    expect(fetchMock.mock.calls[0][0]).toBe('/marketplace-browser/sessions/session/buyer-checkout');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).command).toEqual({
      kind: 'open',
      itemId: '7',
      sellerId: '33',
      priceCents: 1200,
    });
    await expect(checkout.step({ kind: 'pay', quote: crypto.randomUUID() })).rejects.toThrow();
    fetchMock.mockRejectedValueOnce(new Error('Netzwerk unterbrochen'));
    expect((await checkout.step({ kind: 'pay', quote })).phase).toBe('unknown');
    await expect(checkout.step({ kind: 'pay', quote })).rejects.toThrow();
    await expect(checkout.open(account, item)).rejects.toThrow();
    expect(browser.open).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(browser.close).toHaveBeenCalledOnce();
  });

  it('fordert für eine vom Worker beendete Sitzung keinen zweiten Stopp an', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 410 }));
    await expect(service.readItem(account, '2')).rejects.toThrow(/Sitzung wurde beendet/);
    expect(browser.close).not.toHaveBeenCalled();
    expect(browser.listenBrowserSessionPresence.mock.calls[0][4].aborted).toBe(true);
  });

  it('erhält geprüfte Daten und den ursprünglichen Fehler bei fehlender Stoppbestätigung', async () => {
    browser.close.mockRejectedValueOnce(new Error('Browser-Stopp konnte nicht bestätigt werden'));
    await expect(service.readOrders(account, 1)).resolves.toEqual({ orders: [], hasMore: false });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }));
    browser.close.mockRejectedValueOnce(new Error('Browser-Stopp konnte nicht bestätigt werden'));
    await expect(service.readItem(account, '2')).rejects.toThrow(/Vinted-Daten/);
    expect(browser.close).toHaveBeenCalledTimes(2);
    expect(browser.listenBrowserSessionPresence.mock.calls.every((call) => call[4].aborted)).toBe(
      true,
    );
  });

  it('verwirft Antworten nach einem Wechsel und schließt die Sitzung auch bei Fehlern', async () => {
    fetchMock.mockImplementationOnce(async () => {
      workspaceId = 'b';
      return Response.json(response);
    });
    await expect(service.readOrders(account, 1)).rejects.toThrow(/geändert/);
    workspaceId = 'a';
    fetchMock.mockImplementationOnce(async () => Response.json({ kind: 'order', order: {} }));
    await expect(service.readOrder(account, '2')).rejects.toThrow();
    expect(browser.close).toHaveBeenCalledTimes(2);
  });

  it('berücksichtigt nur bestätigte Wartezeiten des betroffenen Kontos', async () => {
    const retryAt = new Date(Date.now() + 60_000).toISOString();
    fetchMock.mockImplementationOnce(async () => Response.json({ kind: 'rate_limited', retryAt }));
    await expect(service.readItem(account, '2')).rejects.toMatchObject({ retryAt });
    await expect(service.readItem(account, '3')).rejects.toBeInstanceOf(VintedBuyerRateLimitError);
    expect(browser.open).toHaveBeenCalledTimes(1);
    await expect(
      service.readOrders({ ...account, connectionId: 'd', externalAccountId: '77' }, 1),
    ).resolves.toEqual({ orders: [], hasMore: false });
  });

  it('sendet nach einem Nutzerwechsel während der Preisabfrage kein Angebot', async () => {
    const preview = service.readOfferTotal(account, item, 1080, new AbortController().signal);
    const send = service.send(account, {
      kind: 'offer',
      itemId: '7',
      sellerId: '33',
      conversationId: null,
      priceCents: 1080,
      originalPriceCents: 1200,
      currency: 'EUR',
    });
    vi.spyOn(TestBed.inject(AuthService), 'currentUser').mockReturnValue(null);
    await expect(preview).rejects.toThrow();
    await expect(send).resolves.toEqual({ outcome: 'failed', errorCode: 'forbidden' });
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/buyer-send'))).toBe(false);
  });

  it('wartet vor dem Versand auf die Freigabe des Kontos durch die Preisvorschau', async () => {
    let finishClose!: () => void;
    browser.close.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishClose = () => resolve(undefined);
        }),
    );
    fetchMock.mockResolvedValueOnce(
      Response.json({
        kind: 'pricing',
        itemId: '7',
        offerCents: 1080,
        totalCents: 1204,
        originalPriceCents: 1200,
        currency: 'EUR',
      }),
    );
    fetchMock.mockResolvedValueOnce(Response.json({ outcome: 'failed', errorCode: 'offer_price' }));
    const preview = service.readOfferTotal(account, item, 1080, new AbortController().signal);
    const send = service.send(account, {
      kind: 'offer',
      itemId: '7',
      sellerId: '33',
      conversationId: null,
      priceCents: 1080,
      originalPriceCents: 1200,
      currency: 'EUR',
    });
    expect(await preview).toBe(1204);
    expect(browser.open).toHaveBeenCalledTimes(1);
    finishClose();
    expect(await send).toMatchObject({ outcome: 'failed', errorCode: 'offer_price' });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/marketplace-browser/sessions/session/buyer',
      '/marketplace-browser/sessions/session/buyer-send',
    ]);
  });

  it('trennt eine einmalige Käuferaktion von Leseaufrufen und wiederholt bei fehlender Antwort nichts', async () => {
    const command = {
      kind: 'offer',
      itemId: '7',
      sellerId: '33',
      conversationId: null,
      originalPriceCents: 1200,
      priceCents: 1080,
      currency: 'EUR',
    } as const;
    const receipt = {
      outcome: 'sent',
      messagingId: '25000000-0000-4000-8000-000000000033',
      conversationId: '71',
      transactionId: '22',
      externalMessageId: '80',
    };
    fetchMock.mockResolvedValueOnce(Response.json(receipt));
    browser.close.mockRejectedValueOnce(new Error('Stoppbestätigung fehlt'));
    const [first, second] = await Promise.all([
      service.send(account, command),
      service.send(account, command),
    ]);
    expect(first).toEqual(receipt);
    expect(second.outcome).toBe('failed');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      '/marketplace-browser/sessions/session/buyer-send',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      workspaceId: 'a',
      connectionId: 'c',
      accountId: '42',
      command,
    });
    fetchMock.mockResolvedValueOnce(Response.json(receipt));
    expect((await service.send(account, { ...command, conversationId: '80' })).outcome).toBe(
      'unknown',
    );
    fetchMock.mockRejectedValueOnce(new Error('Netzwerkverbindung unterbrochen'));
    await expect(service.send(account, command)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(browser.close).toHaveBeenCalledTimes(3);
  });

  it('sperrt einen unzulässigen Empfänger und leere Nachrichten vor dem Öffnen', async () => {
    const command = {
      kind: 'message',
      itemId: '7',
      sellerId: '42',
      conversationId: null,
      originalPriceCents: 1200,
      text: 'Frage',
      currency: 'EUR',
    } as const;
    expect((await service.send(account, command)).outcome).toBe('failed');
    await expect(
      service.send(account, { ...command, sellerId: '10', text: ' ' }),
    ).rejects.toThrow();
    expect(browser.open).not.toHaveBeenCalled();
  });

  it('öffnet bei Abbruch keine neue Sitzung und liest nach einem Abbruch keine Artikeldaten', async () => {
    const controller = new AbortController();
    browser.open.mockImplementationOnce(async () => {
      controller.abort();
      return 'session';
    });
    await expect(service.readItem(account, '2', controller.signal)).rejects.toThrow();
    await expect(service.readItem(account, '3', controller.signal)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(browser.open).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledOnce();
  });
});
