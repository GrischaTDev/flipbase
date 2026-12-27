import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { MarketplaceFavoriteNotificationApiService } from './marketplace-favorite-notification-api.service';

const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
let api: MarketplaceFavoriteNotificationApiService;
let rpc: ReturnType<typeof vi.fn>;
let client: {
  rpc: typeof rpc;
  from: ReturnType<typeof vi.fn>;
  channel: ReturnType<typeof vi.fn>;
  removeChannel: ReturnType<typeof vi.fn>;
  realtime: { setAuth: ReturnType<typeof vi.fn> };
};
beforeEach(() => {
  rpc = vi.fn();
  client = {
    rpc,
    from: vi.fn(),
    channel: vi.fn(),
    removeChannel: vi.fn().mockResolvedValue('ok'),
    realtime: { setAuth: vi.fn().mockResolvedValue(undefined) },
  };
  TestBed.configureTestingModule({
    providers: [{ provide: SupabaseService, useValue: { client } }],
  });
  api = TestBed.inject(MarketplaceFavoriteNotificationApiService);
});
afterEach(() => TestBed.resetTestingModule());
describe('Favoritenmeldungen an der Servergrenze', () => {
  it('wiederholt einen abgebrochenen Leseabruf einmal, ohne einen behobenen Fehler zu melden', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: '' }, status: 0 })
      .mockResolvedValueOnce({ data: { ...scope, items: [], unreadCount: 2 }, error: null });
    expect((await api.read(scope.workspaceId)).unreadCount).toBe(2);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(
      Array(2).fill('marketplace_read_favorite_notifications'),
    );
  });
  it('meldet einen Verbindungsabbruch erst, wenn auch der nächste Abruf scheitert', async () => {
    const interrupted = { data: null, error: { code: '' }, status: 0 };
    const reports = () =>
      rpc.mock.calls.filter(([name]) => name === 'platform_report_app_error').length;
    rpc.mockResolvedValue(interrupted);
    await expect(api.read(scope.workspaceId)).rejects.toThrow();
    expect(reports()).toBe(0);
    await expect(api.read(scope.workspaceId)).rejects.toThrow();
    expect(reports()).toBe(1);
    rpc.mockResolvedValueOnce({ data: { ...scope, items: [], unreadCount: 0 }, error: null });
    await api.read(scope.workspaceId);
    await expect(api.read(scope.workspaceId)).rejects.toThrow();
    expect(reports()).toBe(1);
  });
  it('liest nur den angeforderten Workspace und weist fremde Antworten zurück', async () => {
    rpc.mockResolvedValueOnce({ data: { ...scope, items: [], unreadCount: 0 }, error: null });
    expect((await api.read(scope.workspaceId)).items).toEqual([]);
    expect(rpc).toHaveBeenCalledWith('marketplace_read_favorite_notifications', {
      p_workspace_id: scope.workspaceId,
    });
    rpc.mockResolvedValueOnce({
      data: { workspaceId: 'foreign', items: [], unreadCount: 0 },
      error: null,
    });
    await expect(api.read(scope.workspaceId)).rejects.toThrow();
  });
  it('ergänzt nur das Bild desselben Inserats und Vinted-Kontos', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        workspaceId: scope.workspaceId,
        unreadCount: 1,
        items: [
          {
            id: '7',
            connectionId: scope.connectionId,
            accountName: 'Konto',
            observedAt: '2026-10-01T10:00:00Z',
            read: false,
            listings: [
              { entryId: 'listing-a', title: 'Schal', previousFavorites: 0, favorites: 1 },
            ],
          },
        ],
      },
      error: null,
    });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'listing-a',
            connection_id: scope.connectionId,
            image_url: 'https://images.vinted.net/schal.jpg',
          },
          {
            id: 'listing-a',
            connection_id: 'other',
            image_url: 'https://images.vinted.net/falsch.jpg',
          },
        ],
        error: null,
      }),
    };
    client.from.mockReturnValue(query);
    const feed = await api.read(scope.workspaceId);
    expect(feed.items[0].listings[0].imageUrl).toBe('https://images.vinted.net/schal.jpg');
    expect(query.eq).toHaveBeenCalledWith('workspace_id', scope.workspaceId);
    expect(query.eq).toHaveBeenCalledWith('kind', 'publication');
    expect(query.in).toHaveBeenCalledWith('id', ['listing-a']);
  });
  it('speichert kontogebunden mit der bestätigten Einstellungsfassung', async () => {
    const settings = { ...scope, enabled: true, version: 4 };
    rpc.mockResolvedValueOnce({ data: settings, error: null });
    expect(await api.readSettings(scope)).toEqual(settings);
    rpc.mockResolvedValueOnce({ data: { ...settings, enabled: false, version: 5 }, error: null });
    expect((await api.setSettings(settings, false)).enabled).toBe(false);
    expect(rpc).toHaveBeenLastCalledWith('marketplace_set_favorite_notification_settings', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_enabled: false,
      p_expected_version: 4,
    });
  });
  it('gibt verständliche Konflikt-, Rechte- und Rolloutfehler ohne Serverdetails zurück', async () => {
    for (const [code, text] of [
      ['57014', 'zu lange'],
      ['40001', 'geändert'],
      ['42501', 'keinen Zugriff'],
      ['PGRST202', 'noch nicht verfügbar'],
    ]) {
      rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'secret' } });
      await expect(api.read(scope.workspaceId)).rejects.toThrow(text);
    }
  });
  it('bestätigt Markieren nur bei bestätigtem Serverergebnis', async () => {
    rpc.mockResolvedValueOnce({ data: { ok: true }, error: null });
    await api.mark(scope.workspaceId, null, true);
    expect(rpc).toHaveBeenCalledWith('marketplace_mark_favorite_notifications', {
      p_workspace_id: scope.workspaceId,
      p_clear: true,
    });
    rpc.mockResolvedValueOnce({ data: { ok: false }, error: null });
    await expect(api.mark(scope.workspaceId, '7', false)).rejects.toThrow();
  });
  it('abonniert ausschließlich private Invalidierungen und entfernt den Kanal', () => {
    const on = vi.fn().mockReturnThis();
    const subscribe = vi.fn().mockReturnThis();
    const channel = { on, subscribe };
    client.channel.mockReturnValue(channel);
    const changed = vi.fn();
    const reconnect = vi.fn();
    const cleanup = api.listen(scope.workspaceId, changed, reconnect);
    expect(client.channel).toHaveBeenCalledWith('workspace:workspace-a:marketplace_notifications', {
      config: { private: true },
    });
    expect(on).toHaveBeenCalledWith(
      'broadcast',
      { event: 'favorite_notifications_changed' },
      changed,
    );
    subscribe.mock.calls[0][0]('SUBSCRIBED');
    expect(reconnect).toHaveBeenCalledOnce();
    api.authenticate('new-token');
    expect(client.realtime.setAuth).toHaveBeenCalledWith('new-token');
    cleanup();
    expect(client.removeChannel).toHaveBeenCalledWith(channel);
  });
});
