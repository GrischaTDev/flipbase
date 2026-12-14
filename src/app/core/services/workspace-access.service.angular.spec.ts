import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';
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
  const channel = {
    topic: 'realtime:workspace:workspace-1:access',
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser } },
      { provide: Router, useValue: { navigate } },
      { provide: SyncStatusService, useValue: new SyncStatusService() },
      {
        provide: SupabaseService,
        useValue: {
          client: { rpc, from, channel: () => channel, removeChannel: vi.fn() },
        },
      },
    ],
  });
  const service = TestBed.inject(WorkspaceAccessService);
  TestBed.tick();
  return { service, rpc, navigate, currentUser, query };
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
    rpc.mockResolvedValueOnce({ data: [], error: null });

    await service.refresh();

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
