import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { WorkspaceService } from './workspace.service';
import { Workspace } from '../models/flipbase.models';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { SyncStatusService } from './sync-status.service';

describe('WorkspaceService', () => {
  describe('Konto laden', () => {
    const incompleteWorkspace: Workspace = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Mein Workspace',
      currency: 'EUR',
      tax_mode: 'diff_25a',
      min_roi_percent: 30,
      min_profit_amount: 15,
      setup_completed_at: null,
    };

    function setupWorkspaceLifecycle() {
      const currentUser = signal<{ id: string } | null>({ id: 'user-a' });
      const order = vi.fn().mockResolvedValue({ data: [incompleteWorkspace], error: null });
      const select = vi.fn(() => ({ order }));
      const from = vi.fn(() => ({ select }));
      const syncStatus = new SyncStatusService();
      const injector = Injector.create({
        providers: [
          { provide: SupabaseService, useValue: { client: { from } } },
          { provide: AuthService, useValue: { isAuthenticated: () => true, currentUser } },
          { provide: SyncStatusService, useValue: syncStatus },
        ],
      });
      const workspaceService = runInInjectionContext(injector, () => new WorkspaceService());
      return { workspaceService, order, syncStatus, currentUser };
    }

    it('wählt auf einem neuen Gerät den ersten nicht archivierten Workspace', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();
      const archived = { ...incompleteWorkspace, archived_at: '2026-10-01T12:00:00Z' };
      const active = { ...incompleteWorkspace, id: 'active-workspace' };
      order.mockResolvedValueOnce({ data: [archived, active], error: null });

      await workspaceService.ensureLoaded();

      expect(workspaceService.currentWorkspace()).toEqual(active);
      expect(workspaceService.workspaces()).toEqual([archived, active]);
    });

    it('lässt ausschließlich archivierte Workspaces weiter zum Lesen öffnen', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();
      const archived = { ...incompleteWorkspace, archived_at: '2026-10-01T12:00:00Z' };
      order.mockResolvedValueOnce({ data: [archived], error: null });

      await workspaceService.ensureLoaded();

      expect(workspaceService.currentWorkspace()).toEqual(archived);
    });

    it('lädt beim direkten Kontowechsel neue Workspaces statt den bisherigen Cache zu verwenden', async () => {
      const { workspaceService, order, currentUser } = setupWorkspaceLifecycle();
      await workspaceService.ensureLoaded();
      const nextWorkspace = { ...incompleteWorkspace, id: 'workspace-b', name: 'Konto B' };
      currentUser.set({ id: 'user-b' });
      order.mockResolvedValueOnce({ data: [nextWorkspace], error: null });

      const pending = workspaceService.ensureLoaded();
      expect(workspaceService.currentWorkspace()).toBeNull();
      await pending;

      expect(order).toHaveBeenCalledTimes(2);
      expect(workspaceService.workspaces()).toEqual([nextWorkspace]);
    });

    it.each(['success', 'error'])(
      'verwirft die verspätete %s-Antwort des vorherigen Kontos',
      async (outcome) => {
        const { workspaceService, order, currentUser, syncStatus } = setupWorkspaceLifecycle();
        interface WorkspaceResponse {
          data: Workspace[] | null;
          error: { message: string } | null;
        }
        let finishPrevious = (_response: WorkspaceResponse): void => {
          throw new Error('Previous workspace request missing');
        };
        const previousResponse = new Promise<WorkspaceResponse>((resolve) => {
          finishPrevious = resolve;
        });
        order.mockReturnValueOnce(previousResponse);
        const previousLoad = workspaceService.ensureLoaded();
        const nextWorkspace = { ...incompleteWorkspace, id: 'workspace-b', name: 'Konto B' };
        currentUser.set({ id: 'user-b' });
        order.mockResolvedValueOnce({ data: [nextWorkspace], error: null });
        await workspaceService.ensureLoaded();
        expect(workspaceService.currentWorkspace()).toEqual(nextWorkspace);

        finishPrevious(
          outcome === 'success'
            ? { data: [incompleteWorkspace], error: null }
            : { data: null, error: { message: 'Old account denied' } },
        );
        await previousLoad;

        expect(workspaceService.currentWorkspace()).toEqual(nextWorkspace);
        expect(workspaceService.loadError()).toBeNull();
        expect(syncStatus.fehler()).toEqual([]);
      },
    );

    it('erhält nach A-B-A-Wechsel die neue A-Anfrage während des alten A-Abschlusses', async () => {
      const { workspaceService, order, currentUser } = setupWorkspaceLifecycle();
      interface WorkspaceResponse {
        data: Workspace[];
        error: null;
      }
      let finishPrevious = (_response: WorkspaceResponse): void => {
        throw new Error('Previous request missing');
      };
      let finishNext = (_response: WorkspaceResponse): void => {
        throw new Error('Next request missing');
      };
      const previousResponse = new Promise<WorkspaceResponse>((resolve) => {
        finishPrevious = resolve;
      });
      const nextResponse = new Promise<WorkspaceResponse>((resolve) => {
        finishNext = resolve;
      });
      order.mockReturnValueOnce(previousResponse);
      const previousLoad = workspaceService.ensureLoaded();
      currentUser.set({ id: 'user-b' });
      await workspaceService.ensureLoaded();
      currentUser.set({ id: 'user-a' });
      order.mockReturnValueOnce(nextResponse);
      const nextLoad = workspaceService.ensureLoaded();

      finishPrevious({ data: [incompleteWorkspace], error: null });
      await previousLoad;
      expect(workspaceService.currentWorkspace()).toBeNull();
      expect(workspaceService.isLoading()).toBe(true);

      const refreshedWorkspace = { ...incompleteWorkspace, name: 'Neu geladenes Konto A' };
      finishNext({ data: [refreshedWorkspace], error: null });
      await nextLoad;
      expect(workspaceService.currentWorkspace()).toEqual(refreshedWorkspace);
      expect(workspaceService.isLoading()).toBe(false);
    });

    it('führt parallele Ladeanforderungen nur einmal gegen die Datenbank aus', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();

      const first = workspaceService.ensureLoaded();
      const second = workspaceService.ensureLoaded();
      await Promise.all([first, second]);

      expect(order).toHaveBeenCalledOnce();
      expect(workspaceService.workspaces()).toEqual([incompleteWorkspace]);
      expect(workspaceService.loadError()).toBeNull();
    });

    it('lässt einen fehlgeschlagenen Ladevorgang erneut versuchen', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();
      order
        .mockResolvedValueOnce({ data: null, error: { message: 'Verbindung getrennt' } })
        .mockResolvedValueOnce({ data: [incompleteWorkspace], error: null });

      await workspaceService.ensureLoaded();
      expect(workspaceService.loadError()).toBeInstanceOf(Error);

      await workspaceService.ensureLoaded();

      expect(order).toHaveBeenCalledTimes(2);
      expect(workspaceService.loadError()).toBeNull();
      expect(workspaceService.currentWorkspace()).toEqual(incompleteWorkspace);
    });

    it('lädt nach einem noch fehlenden Workspace bei einem neuen Versuch erneut', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();
      order
        .mockResolvedValueOnce({ data: [], error: null })
        .mockResolvedValueOnce({ data: [incompleteWorkspace], error: null });

      await workspaceService.ensureLoaded();
      expect(workspaceService.currentWorkspace()).toBeNull();

      await workspaceService.ensureLoaded();

      expect(order).toHaveBeenCalledTimes(2);
      expect(workspaceService.currentWorkspace()).toEqual(incompleteWorkspace);
    });
  });

  let service: WorkspaceService;

  beforeEach(async () => {
    const injector = Injector.create({ providers: [] });
    service = runInInjectionContext(injector, () => new WorkspaceService());
    // Die Workspace-Signale starten bewusst leer, damit ohne Anmeldung keine
    // Abfragen mit der Mock-Kennung "ws-1" an die Datenbank gehen. Ohne
    // Backend-Dienst faellt der Dienst auf die Standard-Workspaces zurueck -
    // fuer diese Tests wird dieser Zustand hier ausdruecklich hergestellt.
    await service.loadWorkspaces();
  });

  it('startet ohne Anmeldung mit leeren Signalen, damit keine ungueltige Workspace-Kennung abgefragt wird', () => {
    const injector = Injector.create({ providers: [] });
    const frisch = runInInjectionContext(injector, () => new WorkspaceService());

    expect(frisch.workspaces()).toEqual([]);
    expect(frisch.currentWorkspace()).toBeNull();
  });

  it('lädt ohne Backend ein Konto für die lokale Vorschau', () => {
    const list = service.workspaces();
    expect(list.length).toBeGreaterThanOrEqual(1);
    expect(service.currentWorkspace()).toBeDefined();
  });
});
