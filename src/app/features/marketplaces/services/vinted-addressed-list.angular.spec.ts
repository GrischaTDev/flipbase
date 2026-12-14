import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { MarketplaceResponseError, parseMarketplacePage } from '../models/marketplace-response';
import type {
  VintedAccountListPage,
  VintedAccountListRequest,
} from '../models/vinted-account-list';
import { createMarketplaceFixtures } from '../testing/marketplace-fixtures';
import { MarketplaceAccountStore } from './marketplace-account.store';
import { MarketplaceApiError, MarketplaceApiService } from './marketplace-api.service';
import { VintedAccountViewService } from './vinted-account-view.service';
import { createVintedAccountList } from './vinted-addressed-list';
import { VintedListFirstPages } from './vinted-list-first-pages';

const fixtures = createMarketplaceFixtures();
const scope = fixtures.connections[0];

function conversationPage(
  title = 'Gespräch A',
  workspaceId = scope.workspaceId,
): VintedAccountListPage {
  return {
    ...parseMarketplacePage(
      {
        items: [{ workspaceId, connectionId: scope.connectionId, id: 'conversation-a', title }],
        total: 1,
        nextCursor: null,
      },
      { workspaceId, connectionId: scope.connectionId },
    ),
    filterCounts: {},
  };
}

let showAllAccounts = signal(true);
let workspace = signal({ id: scope.workspaceId });
let connections = signal(fixtures.connections);
let query = signal('');
let read: ReturnType<
  typeof vi.fn<(request: VintedAccountListRequest) => Promise<VintedAccountListPage>>
>;
let list: ReturnType<typeof createVintedAccountList>;

async function settle(): Promise<void> {
  TestBed.tick();
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

async function advance(milliseconds: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(milliseconds);
  await settle();
}

function createListWithCache(cache = new VintedListFirstPages()) {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: VintedAccountViewService, useValue: { showAllAccounts } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          connections,
          observeCombinedImports: () => () => undefined,
          vintedListFirstPages: cache,
        },
      },
      { provide: MarketplaceApiService, useValue: { readVintedList: read } },
    ],
  });
  return TestBed.runInInjectionContext(() =>
    createVintedAccountList(() => ({ kind: 'conversation', query: query() })),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  showAllAccounts = signal(true);
  workspace = signal({ id: scope.workspaceId });
  connections = signal(fixtures.connections.map((account) => ({ ...account })));
  query = signal('');
  read = vi
    .fn<(request: VintedAccountListRequest) => Promise<VintedAccountListPage>>()
    .mockResolvedValue(conversationPage());
  list = createListWithCache();
});

afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
});

describe('Wiederaufnahme der gemeinsamen Vinted-Gesprächsliste', () => {
  it.each([
    ['Lesefehler', new MarketplaceApiError('request_failed'), ['Gespräch A']],
    ['entzogener Berechtigung', new MarketplaceApiError('forbidden'), []],
  ])(
    'zeigt beim Wiedereinstieg nach %s nur den weiterhin zugänglichen Cache und liest neu',
    async (_reason, error, expectedTitles) => {
      await settle();
      expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
      const cache = TestBed.inject(MarketplaceAccountStore).vintedListFirstPages;
      read.mockRejectedValueOnce(error);
      await list.refresh();
      expect(list.error()).not.toBeNull();

      TestBed.resetTestingModule();
      let finishRead!: (page: VintedAccountListPage) => void;
      read.mockImplementation(
        () => new Promise<VintedAccountListPage>((resolve) => (finishRead = resolve)),
      );
      list = createListWithCache(cache);
      await settle();

      expect(list.page()?.items.map((entry) => entry.title) ?? []).toEqual(expectedTitles);
      expect(list.loading()).toBe(true);
      expect(read).toHaveBeenCalledTimes(3);

      finishRead(conversationPage('Aktuelles Gespräch'));
      await settle();
      expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Aktuelles Gespräch']);
      expect(list.loading()).toBe(false);
      expect(list.error()).toBeNull();
    },
  );

  it('holt die Liste nach einem vorübergehenden Fehler ohne neue Synchronisierung automatisch nach', async () => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', { status: 503 }));

    await settle();
    expect(list.loading()).toBe(true);
    expect(list.error()).toBeNull();
    expect(list.page()).toBeNull();
    expect(read).toHaveBeenCalledOnce();

    await advance(499);
    expect(read).toHaveBeenCalledOnce();
    await advance(1);

    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith({
      workspaceId: scope.workspaceId,
      kind: 'conversation',
      query: '',
      cursor: undefined,
    });
    expect(connections().map((account) => account.lastSyncedAt)).toEqual([null, null]);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
    expect(list.loading()).toBe(false);
    expect(list.error()).toBeNull();
  });

  it('behält die bekannte Liste während der Wiederholung und zeigt erst nach drei Fehlversuchen den Fehler', async () => {
    await settle();
    read.mockRejectedValue(
      new MarketplaceApiError('request_failed', { code: 'PGRST003', status: 504 }),
    );
    const refreshed = list.refresh();
    await settle();

    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
    expect(list.loading()).toBe(true);
    expect(list.error()).toBeNull();

    await advance(500);
    expect(read).toHaveBeenCalledTimes(3);
    expect(list.loading()).toBe(true);
    expect(list.error()).toBeNull();
    await advance(1499);
    expect(read).toHaveBeenCalledTimes(3);
    await advance(1);
    await refreshed;

    expect(read).toHaveBeenCalledTimes(4);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
    expect(list.loading()).toBe(false);
    expect(list.error()).not.toBeNull();
    await advance(10_000);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it.each([
    { status: 0 },
    { status: 408 },
    { status: 429 },
    { status: 502 },
    { status: 503 },
    { status: 504 },
    { code: 'PGRST000' },
    { code: 'PGRST001' },
    { code: 'PGRST002' },
    { code: 'PGRST003' },
  ])('wiederholt einen bekannten vorübergehenden Lesefehler %j', async (response) => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', response));
    await settle();
    await advance(500);

    expect(read).toHaveBeenCalledTimes(2);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
    expect(list.loading()).toBe(false);
    expect(list.error()).toBeNull();
  });

  it.each([
    ['fehlende Berechtigung', new MarketplaceApiError('forbidden', { code: '42501', status: 403 })],
    [
      'fehlende Serverfunktion',
      new MarketplaceApiError('unavailable', { code: 'PGRST202', status: 404 }),
    ],
    ['Kontenlimit', new MarketplaceApiError('account_limit', { status: 503 })],
    ['ungültige Antwort', new MarketplaceResponseError()],
    ['unbekannte Anfrageursache', new MarketplaceApiError('request_failed')],
    [
      'SQL-Abbruch mit HTTP 500',
      new MarketplaceApiError('request_failed', { code: '57014', status: 500 }),
    ],
    [
      'SQL-Abbruch mit HTTP 504',
      new MarketplaceApiError('request_failed', { code: '57014', status: 504 }),
    ],
    [
      'ungültiger Cursor',
      new MarketplaceApiError('request_failed', { code: '22023', status: 400 }),
    ],
    ['fehlende Anmeldung', new MarketplaceApiError('request_failed', { status: 401 })],
  ])('wiederholt %s nicht automatisch', async (_label, error) => {
    read.mockRejectedValueOnce(error);
    await settle();
    expect(list.loading()).toBe(false);
    expect(list.error()).not.toBeNull();
    await advance(10_000);

    expect(read).toHaveBeenCalledOnce();
    expect(list.page()).toBeNull();
    expect(list.error()).not.toBeNull();
  });

  it('ersetzt eine wartende Wiederholung sofort durch den manuellen Neuabruf', async () => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', { status: 503 }));
    await settle();
    expect(list.loading()).toBe(true);

    const refreshed = list.refresh();
    await settle();
    await refreshed;
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
    expect(list.error()).toBeNull();
    await advance(10_000);

    expect(read).toHaveBeenCalledTimes(2);
    expect(list.loading()).toBe(false);
    expect(list.error()).toBeNull();
  });

  it('verwirft die geplante Wiederholung des alten Suchfilters', async () => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', { status: 503 }));
    await settle();
    query.set('Schal');
    read.mockResolvedValue(conversationPage('Anfrage zum Schal'));
    await settle();
    await advance(10_000);

    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.map(([request]) => request.query)).toEqual(['', 'Schal']);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Anfrage zum Schal']);
    expect(list.error()).toBeNull();
  });

  it('führt nach dem Workspacewechsel keine wartenden Anfragen für den alten Workspace aus', async () => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', { status: 503 }));
    await settle();
    workspace.set({ id: 'workspace-b' });
    connections.update((accounts) =>
      accounts.map((account) => ({ ...account, workspaceId: 'workspace-b' })),
    );
    read.mockResolvedValue(conversationPage('Gespräch im neuen Workspace', 'workspace-b'));
    expect(list.page()).toBeNull();
    await settle();
    await advance(10_000);

    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.map(([request]) => request.workspaceId)).toEqual([
      scope.workspaceId,
      'workspace-b',
    ]);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch im neuen Workspace']);
    expect(list.error()).toBeNull();
  });

  it('beendet die Wiederholungen beim Wechsel in ein Einzelkonto', async () => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', { status: 503 }));
    await settle();
    showAllAccounts.set(false);
    await settle();
    await advance(10_000);

    expect(read).toHaveBeenCalledOnce();
    expect(list.page()).toBeNull();
    expect(list.loading()).toBe(false);
    expect(list.error()).toBeNull();
  });

  it('startet nach dem Zerstören der Ansicht keine wartenden Wiederholungen mehr', async () => {
    read.mockRejectedValueOnce(new MarketplaceApiError('request_failed', { status: 503 }));
    await settle();
    TestBed.resetTestingModule();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(read).toHaveBeenCalledOnce();
    expect(list.page()).toBeNull();
    expect(list.error()).toBeNull();
  });

  it('übernimmt keinen verspäteten Fehler nach dem Zerstören der Ansicht', async () => {
    let rejectPending!: (reason: unknown) => void;
    const pending = new Promise<VintedAccountListPage>((_resolve, reject) => {
      rejectPending = reject;
    });
    read.mockReturnValueOnce(pending);
    await settle();
    TestBed.resetTestingModule();
    rejectPending(new MarketplaceApiError('request_failed', { status: 503 }));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(read).toHaveBeenCalledOnce();
    expect(list.page()).toBeNull();
    expect(list.error()).toBeNull();
  });

  it('lässt einen verspäteten alten Fehler den neueren erfolgreichen Listenstand nicht überschreiben', async () => {
    let rejectPending!: (reason: unknown) => void;
    const pending = new Promise<VintedAccountListPage>((_resolve, reject) => {
      rejectPending = reject;
    });
    read.mockReturnValueOnce(pending);
    await settle();
    connections.update((accounts) =>
      accounts.map((account) => ({ ...account, lastSyncedAt: '2026-12-11T11:00:00Z' })),
    );
    read.mockResolvedValue(conversationPage('Neues Preisangebot'));
    await settle();
    rejectPending(new MarketplaceApiError('request_failed', { status: 503 }));
    await advance(10_000);

    expect(read).toHaveBeenCalledTimes(2);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Neues Preisangebot']);
    expect(list.loading()).toBe(false);
    expect(list.error()).toBeNull();
  });

  it('nutzt eine frische gespeicherte Erstseite sofort ohne erneute Datenbankabfrage und lädt nach refresh oder neuem Abgleich frisch', async () => {
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    const cache = TestBed.inject(MarketplaceAccountStore).vintedListFirstPages;

    TestBed.resetTestingModule();
    list = createListWithCache(cache);
    await settle();

    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Gespräch A']);
    expect(list.loading()).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);

    read.mockResolvedValueOnce(conversationPage('Manuell aktualisiert'));
    await list.refresh();
    expect(read).toHaveBeenCalledTimes(2);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Manuell aktualisiert']);

    read.mockResolvedValueOnce(conversationPage('Nach Synchronisierung'));
    connections.update((accounts) =>
      accounts.map((account) => ({ ...account, lastSyncedAt: '2026-12-14T12:00:00Z' })),
    );
    await settle();
    expect(read).toHaveBeenCalledTimes(3);
    expect(list.page()?.items.map((entry) => entry.title)).toEqual(['Nach Synchronisierung']);
  });
});
