import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedCloudBrowserApiService } from './vinted-cloud-browser-api.service';
import { VintedBuyerService, VintedBuyerRateLimitError } from './vinted-buyer.service';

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
    close: vi.fn(),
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
        { provide: MarketplaceApiService, useValue: api },
        { provide: VintedCloudBrowserApiService, useValue: browser },
      ],
    });
    service = TestBed.inject(VintedBuyerService);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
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
