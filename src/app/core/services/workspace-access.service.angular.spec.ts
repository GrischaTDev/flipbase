import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';
import { WorkspaceMemberService } from './workspace-member.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceAccess, WorkspaceAccessService } from './workspace-access.service';

const activeAccess: WorkspaceAccess = {
  workspace_id: 'workspace-1',
  access_status: 'active',
  ends_at: null,
  server_time: '2026-10-08T08:00:00.000Z',
};

function setupService() {
  const rpc = vi.fn().mockResolvedValue({ data: [activeAccess], error: null });
  const navigate = vi.fn().mockResolvedValue(true);
  const currentNavigation = signal<{ id: number } | null>(null);
  const lastSuccessfulNavigation = signal<{ id: number } | null>(null);
  const account = {
    id: activeAccess.workspace_id,
    name: 'Firma',
    min_roi_percent: 30,
    min_profit_amount: 15,
  };
  const query = vi.fn(async () => ({ data: [account], error: null }));
  const from = (table: string) => ({
    select: () =>
      table === 'workspaces'
        ? { in: () => ({ order: () => ({ order: query }) }) }
        : {
            eq: () => ({
              eq: async () => ({
                data: [{ workspace_id: account.id, role: 'accountant' }],
                error: null,
              }),
            }),
          },
  });
  const currentUser = signal<{ id: string } | null>({ id: 'admin-1' });
  const channel = vi.fn((topic: string) => ({
    topic: 'realtime:' + topic,
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
  }));
  const removeChannel = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser, userEmail: () => null } },
      { provide: Router, useValue: { navigate, currentNavigation, lastSuccessfulNavigation } },
      { provide: SyncStatusService, useValue: new SyncStatusService() },
      {
        provide: SupabaseService,
        useValue: {
          client: { rpc, from, channel, removeChannel },
        },
      },
    ],
  });
  const service = TestBed.inject(WorkspaceAccessService);
  TestBed.tick();
  return {
    service,
    rpc,
    navigate,
    currentNavigation,
    lastSuccessfulNavigation,
    currentUser,
    query,
    channel,
    removeChannel,
  };
}

describe('WorkspaceAccessService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(activeAccess.server_time));
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('aktualisiert Einladungen im privaten Nutzerkanal nur bis zur Abmeldung', async () => {
    const { service, rpc, currentUser, channel, removeChannel } = setupService();
    await service.refresh();
    const topic = 'user:admin-1:team_invitations';
    expect(channel).toHaveBeenCalledWith(topic, { config: { private: true } });
    const invitation =
      channel.mock.results[channel.mock.calls.findIndex(([name]) => name === topic)].value;
    expect(invitation.on).toHaveBeenCalledWith(
      'broadcast',
      { event: 'team_invitations_changed' },
      expect.any(Function),
    );
    const notify = invitation.on.mock.calls[0][2];
    rpc.mockClear();
    notify();
    await vi.advanceTimersByTimeAsync(0);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(channel).toHaveBeenCalledTimes(2);
    currentUser.set(null);
    TestBed.tick();
    expect(removeChannel).toHaveBeenCalledWith(invitation);
    notify();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('ersetzt offene Einladungen durch Mitglieder, ohne die Teamseite neu zu laden', async () => {
    const { service, rpc, channel } = setupService();
    const owner = { user_id: 'admin-1', role: 'owner' };
    const member = { user_id: 'other', role: 'member' };
    const workspace = TestBed.inject(WorkspaceService);
    await service.refresh();
    await workspace.ensureLoaded();
    const team = TestBed.inject(WorkspaceMemberService);
    rpc.mockResolvedValueOnce({
      data: { members: [owner], invitations: [{ id: 1 }] },
      error: null,
    });
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(team.invites()).toHaveLength(1);
    const access = channel.mock.results.find(({ value }) => value.topic.endsWith(':access'))!.value;
    rpc.mockResolvedValueOnce({ data: [{ ...activeAccess }], error: null });
    rpc.mockResolvedValueOnce({ data: { members: [owner, member], invitations: [] }, error: null });
    access.on.mock.calls[0][2]();
    await vi.advanceTimersByTimeAsync(0);
    TestBed.tick();
    expect(team.isLoading()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(team.invites()).toEqual([]);
    expect(team.members()).toEqual([owner, member]);
    rpc.mockClear();
    await service.refresh();
    TestBed.tick();
    expect(rpc).toHaveBeenCalledExactlyOnceWith('list_my_workspace_access');
  });

  it.each(['pending', 'revoked', 'suspended', 'expired', 'ended', 'active'])(
    'unterscheidet %s beim Ablauf von einer Geschäftsfreigabe',
    async (status) => {
      const { service, rpc, currentUser } = setupService();
      rpc.mockResolvedValueOnce({
        data: [{ ...activeAccess, access_status: status }],
        error: null,
      });
      await service.refresh();
      expect(service.expired()).toBe(status === 'ended' || status === 'expired');
      expect(service.hasActiveAccess()).toBe(status === 'active');
      expect(service.pending()).toBe(status === 'pending');
      currentUser.set({ id: 'other' });
      expect(service.expired()).toBe(false);
      expect(service.hasActiveAccess()).toBe(false);
      expect(service.pending()).toBe(false);
      expect(service.access()).toEqual([]);
    },
  );

  it('behält beim Tabwechsel nach einem Prüfungsfehler den bestätigten Zugang ohne Beta-Umleitung', async () => {
    const { service, rpc, navigate } = setupService();
    await service.refresh();
    service.trackAccount(activeAccess.workspace_id);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });

    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);

    expect(navigate).not.toHaveBeenCalled();
    expect(service.access()).toEqual([activeAccess]);
    expect(service.error()).not.toBeNull();

    await vi.advanceTimersByTimeAsync(5000);
    expect(service.error()).toBeNull();
    expect(service.access()).toEqual([activeAccess]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('meldet auch eine geworfene Ausnahme und wiederholt die Prüfung ohne Beta-Umleitung', async () => {
    const { service, rpc, navigate } = setupService();
    await service.refresh();
    service.trackAccount(activeAccess.workspace_id);
    rpc.mockRejectedValueOnce(new Error('offline'));

    await expect(service.refresh()).rejects.toThrow();

    expect(service.error()).not.toBeNull();
    expect(service.access()).toEqual([activeAccess]);
    expect(navigate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(service.error()).toBeNull();
  });

  it('leitet nach einem Prüfungsfehler bei anschließend bestätigtem Beta-Ende weiterhin um', async () => {
    const { service, rpc, navigate } = setupService();
    await service.refresh();
    service.trackAccount(activeAccess.workspace_id);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    await expect(service.refresh()).rejects.toThrow();
    rpc.mockResolvedValueOnce({
      data: [{ ...activeAccess, access_status: 'ended' }],
      error: null,
    });

    await vi.advanceTimersByTimeAsync(5000);

    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/beta-ended']);
    expect(service.access()[0]?.access_status).toBe('ended');
  });

  it('leitet bei erfolgreich bestätigtem Verlust aller Zugänge um', async () => {
    const { service, rpc, navigate } = setupService();
    await service.refresh();
    service.trackAccount(activeAccess.workspace_id);
    localStorage.setItem('flipbase_last_overview:admin-1:default', '{}');
    rpc.mockResolvedValueOnce({ data: [], error: null });

    await service.refresh();
    expect(localStorage.getItem('flipbase_last_overview:admin-1:default')).toBeNull();

    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/beta-ended']);
  });

  it('wechselt bei bestätigtem Ablauf zum weiteren aktiven Workspace', async () => {
    const { service, rpc, navigate } = setupService();
    await service.refresh();
    service.trackAccount(activeAccess.workspace_id);
    rpc.mockResolvedValueOnce({
      data: [
        { ...activeAccess, access_status: 'expired' },
        { ...activeAccess, workspace_id: 'workspace-2' },
      ],
      error: null,
    });

    await service.refresh();

    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/dashboard']);
  });

  it('teilt die laufende Zugangsprüfung beim Seitenwechsel', async () => {
    const { service, rpc } = setupService();
    await service.refresh();
    rpc.mockClear();
    const results = await Promise.all([service.refresh(), service.refresh('navigation')]);
    expect(results[0]).toEqual(results[1]);
    expect(rpc).toHaveBeenCalledOnce();
    await service.refresh('navigation');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('prüft einen Seitenwechsel einmal und den nächsten erneut', async () => {
    const { service, rpc, currentNavigation } = setupService();
    await service.refresh();
    rpc.mockClear();
    currentNavigation.set({ id: 1 });
    await service.refresh('navigation');
    await service.refresh('navigation');
    expect(rpc).toHaveBeenCalledTimes(1);
    currentNavigation.set({ id: 2 });
    await service.refresh('navigation');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('fragt hinter dem gespeicherten Stand der Übersicht nicht doppelt', async () => {
    const { service, rpc, currentNavigation, lastSuccessfulNavigation } = setupService();
    currentNavigation.set({ id: 1 });
    await service.refresh();
    rpc.mockClear();
    currentNavigation.set(null);
    lastSuccessfulNavigation.set({ id: 1 });
    await service.refresh('navigation');
    expect(rpc).not.toHaveBeenCalled();
    currentNavigation.set({ id: 2 });
    await service.refresh('navigation');
    expect(rpc).toHaveBeenCalledOnce();
  });

  it('übernimmt im laufenden Seitenwechsel einen zwischenzeitlichen Entzug', async () => {
    const { service, rpc, currentNavigation } = setupService();
    currentNavigation.set({ id: 1 });
    await service.refresh('navigation');
    rpc.mockResolvedValue({ data: [{ ...activeAccess, access_status: 'revoked' }], error: null });
    // So meldet auch der Broadcast eine Rechteänderung.
    await service.refresh();
    const rows = await service.refresh('navigation');
    expect(rows.map((row) => row.access_status)).toEqual(['revoked']);
  });

  it('wiederholt eine fehlgeschlagene Prüfung im selben Seitenwechsel', async () => {
    const { service, rpc, currentNavigation } = setupService();
    await service.refresh();
    currentNavigation.set({ id: 1 });
    rpc.mockRejectedValueOnce(new Error('offline'));
    await expect(service.refresh('navigation')).rejects.toThrow();
    rpc.mockClear();
    expect(await service.refresh('navigation')).toHaveLength(1);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it('verwirft einen verspäteten Prüfungsfehler nach dem Abmelden', async () => {
    const { service, rpc, navigate, currentUser } = setupService();
    await service.refresh();
    service.trackAccount(activeAccess.workspace_id);
    let rejectRequest: (reason: Error) => void = () => undefined;
    rpc.mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectRequest = reject)));
    const pending = service.refresh();
    currentUser.set(null);
    TestBed.tick();
    rejectRequest(new Error('offline'));

    await expect(pending).resolves.toEqual([]);
    expect(service.error()).toBeNull();
    expect(service.access()).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });
  it.each(['error', 'active'])(
    'verwirft eine ältere %s-Antwort nach bestätigtem Ablauf',
    async (outcome) => {
      const { service, rpc, navigate } = setupService();
      await service.refresh();
      service.trackAccount(activeAccess.workspace_id);
      let resolve!: (value: unknown) => void;
      rpc.mockReturnValueOnce(new Promise((finish) => (resolve = finish)));
      const previous = service.refresh();
      const ended = [{ ...activeAccess, access_status: 'ended' }];
      rpc.mockResolvedValueOnce({ data: ended, error: null });
      await service.refresh();
      resolve(
        outcome === 'active'
          ? { data: [activeAccess], error: null }
          : { data: null, error: new Error('offline') },
      );
      await expect(previous).resolves.toEqual(ended);
      expect(service.access()).toEqual(ended);
      expect(service.expired()).toBe(true);
      expect(service.error()).toBeNull();
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/beta-ended']);
    },
  );
  it('aktualisiert Konto und Rolle bei Entzug, Rückkehr und Abmeldung direkt am Dienst', async () => {
    const { service, rpc, currentUser, query } = setupService();
    const workspace = TestBed.inject(WorkspaceService);
    await service.refresh();
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.currentWorkspace()?.id).toBe(activeAccess.workspace_id);
    expect(workspace.currentRole()).toBe('accountant');
    expect(workspace.canManageMarketplaceAccounts()).toBe(false);
    await service.refresh();
    TestBed.tick();
    expect(query).toHaveBeenCalledOnce();
    rpc.mockResolvedValueOnce({
      data: [{ ...activeAccess, access_status: 'suspended' }],
      error: null,
    });
    await service.refresh();
    expect(workspace.currentWorkspace()).toBeNull();
    expect(workspace.currentRole()).toBeNull();
    TestBed.tick();
    await service.refresh();
    await workspace.ensureLoaded();
    expect(workspace.currentRole()).toBe('accountant');
    expect(query).toHaveBeenCalledTimes(2);
    currentUser.set(null);
    expect(workspace.currentWorkspace()).toBeNull();
    expect(service.access()).toEqual([]);
  });

  it('erkennt eine ausstehende Bestätigung unabhängig von der Reihenfolge alter Zugänge', async () => {
    const { service, rpc } = setupService();
    const pending = { ...activeAccess, access_status: 'pending' };
    const previous = { ...activeAccess, workspace_id: 'older', access_status: 'ended' };
    for (const data of [
      [pending, previous],
      [previous, pending],
    ]) {
      rpc.mockResolvedValueOnce({ data, error: null });
      await service.refresh();
      expect(service.pending()).toBe(true);
      expect(service.expired()).toBe(false);
    }
  });
});
