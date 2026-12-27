import '@angular/compiler';
import { describe, it, expect, vi } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { isMemberPage, memberHome } from '../config/member-pages';
import { PendingRead, workspaceValue } from './pending-read';
import { WorkspaceService } from './workspace.service';
import { Workspace } from '../models/flipbase.models';
import { WorkspaceAccessService } from './workspace-access.service';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { SyncStatusService } from './sync-status.service';

describe('WorkspaceService', () => {
  it('trennt freigegebene Marktplätze, Warenwirtschaft und Finanzen von den Inhaberbereichen', () => {
    for (const url of [
      '/settings/security',
      '/settings/legal',
      '/settings/team',
      '/plans/credits',
      '/admin',
      '/marketplaces/vinted/accounts',
      '/marketplaces/vinted/settings',
      '/marketplaces/vinted/connect/1',
      '/marketplaces/ebay/connection',
      '/marketplaces/kleinanzeigen/connection',
    ]) {
      expect(isMemberPage(url, ['vinted', 'ebay', 'kleinanzeigen', 'inventory', 'finance'])).toBe(
        false,
      );
    }
    for (const page of [
      'overview',
      'profile',
      'listings/new',
      'listings/relist-plan/1',
      'shipping-labels',
      'messages',
      'activity',
      'statistics',
      'media',
      'feed/favorites',
    ]) {
      expect(isMemberPage('/marketplaces/vinted/' + page, ['vinted'])).toBe(true);
    }
    expect(isMemberPage('/marketplaces/ebay/messages', ['vinted'])).toBe(false);
    expect(isMemberPage('/sales', ['vinted'])).toBe(false);
    expect(isMemberPage('/accounting', ['inventory'])).toBe(false);
    expect(isMemberPage('/accounting', ['finance'])).toBe(true);
    expect(memberHome(['ebay'])).toBe('/marketplaces/ebay/listings');
  });
  describe('Konto laden', () => {
    const incompleteWorkspace: Workspace = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Mein Konto',
      currency: 'EUR',
      tax_mode: 'diff_25a',
      min_roi_percent: 30,
      min_profit_amount: 15,
    };

    function setupWorkspaceLifecycle() {
      const currentUser = signal<{ id: string } | null>({ id: 'user-a' });
      const order = vi.fn().mockResolvedValue({ data: [incompleteWorkspace], error: null });
      const byId = vi.fn().mockImplementation(async (_column: string, id: string) => ({
        data: [{ workspace_id: id, role: 'owner' }],
        error: null,
      }));
      const save = vi.fn().mockResolvedValue({ error: null });
      const update = vi.fn(() => ({ eq: save }));
      const from = vi.fn((table: string) =>
        table === 'workspace_members'
          ? { select: () => ({ eq: () => ({ eq: byId }) }) }
          : { select: () => ({ in: () => ({ order: () => ({ order }) }) }), update },
      );
      const access = signal(
        [incompleteWorkspace.id, 'active-workspace', 'workspace-b'].map((workspace_id) => ({
          workspace_id,
          access_status: 'active',
        })),
      );
      const trackAccount = vi.fn();
      const syncStatus = new SyncStatusService();
      const injector = Injector.create({
        providers: [
          { provide: SupabaseService, useValue: { client: { from } } },
          {
            provide: AuthService,
            useValue: { isAuthenticated: () => !!currentUser(), currentUser },
          },
          {
            provide: WorkspaceAccessService,
            useValue: { access, verifiedUserId: () => currentUser()?.id, trackAccount },
          },
          { provide: SyncStatusService, useValue: syncStatus },
        ],
      });
      const workspaceService = runInInjectionContext(injector, () => new WorkspaceService());
      return {
        workspaceService,
        order,
        syncStatus,
        currentUser,
        access,
        byId,
        update,
        save,
        trackAccount,
      };
    }

    it('wählt auf einem neuen Gerät den ersten nicht archivierten Datensatz', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();
      const archived = { ...incompleteWorkspace, archived_at: '2026-10-01T12:00:00Z' };
      const active = { ...incompleteWorkspace, id: 'active-workspace' };
      order.mockResolvedValueOnce({ data: [archived, active], error: null });

      await workspaceService.ensureLoaded();

      expect(workspaceService.currentWorkspace()).toEqual(active);
      expect(workspaceService.currentRole()).toBe('owner');
    });

    it('lässt ein ausschließlich archiviertes Konto weiter zum Lesen öffnen', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();
      const archived = { ...incompleteWorkspace, archived_at: '2026-10-01T12:00:00Z' };
      order.mockResolvedValueOnce({ data: [archived], error: null });

      await workspaceService.ensureLoaded();

      expect(workspaceService.currentWorkspace()).toEqual(archived);
    });

    it('lädt beim direkten Sitzungswechsel nur das zugehörige Konto', async () => {
      const { workspaceService, order, currentUser } = setupWorkspaceLifecycle();
      await workspaceService.ensureLoaded();
      const nextWorkspace = { ...incompleteWorkspace, id: 'workspace-b', name: 'Konto B' };
      currentUser.set({ id: 'user-b' });
      order.mockResolvedValueOnce({ data: [nextWorkspace], error: null });

      const pending = workspaceService.ensureLoaded();
      expect(workspaceService.currentWorkspace()).toBeNull();
      await pending;

      expect(order).toHaveBeenCalledTimes(2);
      expect(workspaceService.currentWorkspace()).toEqual(nextWorkspace);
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
        expect(syncStatus.failures()).toEqual([]);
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
      const concurrent = workspaceService.ensureLoaded();
      expect(order).toHaveBeenCalledTimes(3);

      const refreshedWorkspace = { ...incompleteWorkspace, name: 'Neu geladenes Konto A' };
      finishNext({ data: [refreshedWorkspace], error: null });
      await Promise.all([nextLoad, concurrent]);
      expect(workspaceService.currentWorkspace()).toEqual(refreshedWorkspace);
      expect(order).toHaveBeenCalledTimes(3);
    });

    it('führt parallele Ladeanforderungen nur einmal gegen die Datenbank aus', async () => {
      const { workspaceService, order } = setupWorkspaceLifecycle();

      const first = workspaceService.ensureLoaded();
      const second = workspaceService.ensureLoaded();
      await Promise.all([first, second]);

      expect(order).toHaveBeenCalledOnce();
      expect(workspaceService.currentWorkspace()).toEqual(incompleteWorkspace);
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

    it('lädt nach einem noch fehlenden Konto bei einem neuen Versuch erneut', async () => {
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

    it('fragt ohne Anmeldung kein Konto ab und gibt nach Abmeldung keine Daten oder Rollen frei', async () => {
      const { workspaceService, currentUser, order } = setupWorkspaceLifecycle();
      expect(workspaceService.currentWorkspace()).toBeNull();
      await workspaceService.ensureLoaded();
      expect(workspaceService.currentRole()).toBe('owner');
      currentUser.set(null);
      expect(workspaceService.currentRole()).toBeNull();
      expect(workspaceService.currentWorkspace()).toBeNull();
      await workspaceService.ensureLoaded();
      expect(order).toHaveBeenCalledOnce();
    });

    it('veröffentlicht nur ein bestätigtes Konto und die dazugehörige Rolle', async () => {
      const { workspaceService, access, order, byId, trackAccount } = setupWorkspaceLifecycle();
      const next = { ...incompleteWorkspace, id: 'workspace-b' };
      access.set([{ workspace_id: next.id, access_status: 'active' }]);
      order.mockResolvedValueOnce({ data: [incompleteWorkspace, next], error: null });
      byId.mockResolvedValueOnce({
        data: [
          { workspace_id: incompleteWorkspace.id, role: 'owner' },
          { workspace_id: next.id, role: 'accountant' },
        ],
        error: null,
      });
      await workspaceService.ensureLoaded();
      expect(workspaceService.currentWorkspace()).toEqual(next);
      expect(byId).toHaveBeenCalledWith('workspace_id', next.id);
      expect(workspaceService.currentRole()).toBe('accountant');
      expect(trackAccount).toHaveBeenCalledExactlyOnceWith(next.id);
      access.set([]);
      expect(workspaceService.currentWorkspace()).toBeNull();
      expect(workspaceService.currentRole()).toBeNull();
    });

    it('trennt bestätigte Ergebnisse und laufende Anfragen nach Leserechten und Anmeldung', async () => {
      const { workspaceService, access, currentUser } = setupWorkspaceLifecycle();
      await workspaceService.ensureLoaded();
      const grants = access().map((row) => ({ ...row, permissions: ['inventory', 'finance'] }));
      access.set(grants);
      const rows = workspaceValue<string[] | null>(workspaceService, null);
      const context = workspaceService.readContext();
      const pending = new PendingRead<void>();
      let release!: () => void;
      const response = new Promise<void>((resolve) => (release = resolve));
      const load = vi.fn(async () => {
        await response;
        if (context === workspaceService.readContext()) rows.set(['alt']);
      });
      rows.set([]);
      const first = pending.run(context, load);
      access.set(grants.map((row) => ({ ...row, permissions: ['finance', 'inventory'] })));
      expect(rows()).toEqual([]);
      expect(pending.run(workspaceService.readContext(), load)).toBe(first);
      expect(load).toHaveBeenCalledOnce();
      access.set(grants.map((row) => ({ ...row, permissions: ['inventory'] })));
      expect(rows()).toBeNull();
      await pending.run(workspaceService.readContext(), async () => rows.set(['neu']));
      release();
      await first;
      expect(rows()).toEqual(['neu']);
      currentUser.set(null);
      expect(rows()).toBeNull();
      currentUser.set({ id: 'user-a' });
      await workspaceService.ensureLoaded();
      expect(rows()).toBeNull();
    });

    it('lädt die Rolle nach kurzzeitigem Entzug derselben Konto-ID erneut', async () => {
      const { workspaceService, access, byId } = setupWorkspaceLifecycle();
      await workspaceService.ensureLoaded();
      const grants = access();
      expect(workspaceService.currentRole()).toBe('owner');
      access.set([]);
      expect(workspaceService.currentWorkspace()).toBeNull();
      access.set(grants);
      byId.mockResolvedValueOnce({
        data: [{ workspace_id: incompleteWorkspace.id, role: 'accountant' }],
        error: null,
      });
      await workspaceService.ensureLoaded();
      expect(workspaceService.currentRole()).toBe('accountant');
      expect(byId).toHaveBeenCalledTimes(2);
    });

    it('verwirft eine verspätete Rollenantwort nach Entzug des Kontozugangs', async () => {
      const { workspaceService, access, byId, trackAccount } = setupWorkspaceLifecycle();
      byId.mockImplementationOnce(async () => {
        access.set([]);
        return { data: [{ workspace_id: incompleteWorkspace.id, role: 'owner' }], error: null };
      });
      await workspaceService.ensureLoaded();
      expect(byId).toHaveBeenCalledOnce();
      expect(workspaceService.currentWorkspace()).toBeNull();
      expect(workspaceService.currentRole()).toBeNull();
      expect(trackAccount).not.toHaveBeenCalled();
    });

    it.each([
      ['entzogen', []],
      ['fremdes Konto', [{ workspace_id: 'workspace-b', role: 'owner' }]],
      ['unbekannte Rolle', [{ workspace_id: incompleteWorkspace.id, role: 'unknown' }]],
    ])('öffnet kein Konto ohne gültige Mitgliedschaft (%s)', async (_reason, rows) => {
      const { workspaceService, byId, trackAccount } = setupWorkspaceLifecycle();
      byId.mockResolvedValueOnce({ data: rows, error: null });
      await workspaceService.ensureLoaded();
      expect(workspaceService.currentWorkspace()).toBeNull();
      expect(workspaceService.currentRole()).toBeNull();
      expect(workspaceService.loadError()).toBeInstanceOf(Error);
      expect(trackAccount).not.toHaveBeenCalled();
      await workspaceService.ensureLoaded();
      expect(workspaceService.currentRole()).toBe('owner');
    });

    it('übernimmt bei einer fehlgeschlagenen Rollenabfrage keine fremden Rechte', async () => {
      const { workspaceService, byId } = setupWorkspaceLifecycle();
      byId.mockResolvedValueOnce({ data: null, error: { message: 'Offline' } });
      await workspaceService.ensureLoaded();
      expect(workspaceService.loadError()).toBeInstanceOf(Error);
      expect(workspaceService.currentWorkspace()).toBeNull();
      expect(workspaceService.currentRole()).toBeNull();
    });

    it('übernimmt Shopdaten ausschließlich für das offene Konto und die aktuelle Version', async () => {
      const { workspaceService } = setupWorkspaceLifecycle();
      await workspaceService.ensureLoaded();
      const state = {
        workspace_id: incompleteWorkspace.id,
        shop_enabled: true,
        shop_entitled: true,
        shop_version: 3,
      };
      workspaceService.applyShopState(state);
      const current = workspaceService.currentWorkspace();
      expect(current?.shop_enabled).toBe(true);
      workspaceService.applyShopState({
        ...state,
        workspace_id: 'workspace-b',
        shop_enabled: false,
        shop_version: 4,
      });
      workspaceService.applyShopState({ ...state, shop_enabled: false, shop_version: 2 });
      workspaceService.applyShopState(state);
      expect(workspaceService.currentWorkspace()).toBe(current);
    });

    it('speichert Kriterien nur im aktuellen Konto und übernimmt erst bestätigte Werte', async () => {
      const { workspaceService, update, save } = setupWorkspaceLifecycle();
      const changes = { min_roi_percent: 40, min_profit_amount: 30 };
      await workspaceService.ensureLoaded();
      expect(
        (await workspaceService.saveDealCriteria('workspace-b', changes)).error,
      ).toBeInstanceOf(Error);
      expect(update).not.toHaveBeenCalled();
      save.mockResolvedValueOnce({ error: { message: 'offline' } });
      expect(
        (await workspaceService.saveDealCriteria(incompleteWorkspace.id, changes)).error,
      ).toBeInstanceOf(Error);
      expect(workspaceService.currentWorkspace()).toEqual(incompleteWorkspace);
      expect(
        (await workspaceService.saveDealCriteria(incompleteWorkspace.id, changes)).error,
      ).toBeNull();
      expect(save).toHaveBeenCalledWith('id', incompleteWorkspace.id);
      expect(workspaceService.currentWorkspace()).toEqual({ ...incompleteWorkspace, ...changes });
    });
    it('übernimmt nach Abmeldung keine verspätete Bestätigung der Deal-Kriterien', async () => {
      const { workspaceService, currentUser, save } = setupWorkspaceLifecycle();
      await workspaceService.ensureLoaded();
      save.mockImplementationOnce(async () => {
        currentUser.set(null);
        return { error: null };
      });
      const result = await workspaceService.saveDealCriteria(incompleteWorkspace.id, {
        min_roi_percent: 40,
        min_profit_amount: 30,
      });
      expect(result.error).toBeInstanceOf(Error);
      expect(workspaceService.currentWorkspace()).toBeNull();
    });
  });
});
