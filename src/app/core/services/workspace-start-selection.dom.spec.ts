import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Workspace } from '../models/flipbase.models';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceAccessService } from './workspace-access.service';
import { WorkspaceService } from './workspace.service';

const archived: Workspace = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Archiv',
  min_roi_percent: 30,
  min_profit_amount: 15,
  archived_at: '2026-10-01T12:00:00Z',
};
const firstActive: Workspace = { ...archived, id: 'first-active', archived_at: null };
const selectedActive: Workspace = { ...archived, id: 'selected-active', archived_at: null };
const workspaces = [archived, firstActive, selectedActive];

function setup(ids = workspaces.map((row) => row.id)) {
  const order = vi.fn().mockResolvedValue({ data: workspaces, error: null });
  const injector = Injector.create({
    providers: [
      {
        provide: SupabaseService,
        useValue: {
          client: {
            from: (table: string) => ({
              select: () =>
                table === 'workspaces'
                  ? { in: () => ({ order: () => ({ order }) }) }
                  : {
                      eq: () => ({
                        eq: async (_column: string, id: string) => ({
                          data: [{ workspace_id: id, role: 'member' }],
                          error: null,
                        }),
                      }),
                    },
            }),
          },
        },
      },
      {
        provide: WorkspaceAccessService,
        useValue: {
          access: () => ids.map((workspace_id) => ({ workspace_id, access_status: 'active' })),
          verifiedUserId: () => 'user-a',
          trackAccount: vi.fn(),
        },
      },
      {
        provide: AuthService,
        useValue: { isAuthenticated: () => true, currentUser: signal({ id: 'user-a' }) },
      },
      { provide: SyncStatusService, useValue: new SyncStatusService() },
    ],
  });
  return runInInjectionContext(injector, () => new WorkspaceService());
}

describe('Bestätigtes Konto beim App-Start', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.removeItem('flipbase_workspace:user-a');
    localStorage.removeItem('flipbase_active_workspace_id');
  });

  it('öffnet ein Einzelkonto ohne die frühere Browserauswahl zu lesen oder zu speichern', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const service = setup([firstActive.id]);
    await service.ensureLoaded();
    expect(service.currentWorkspace()).toEqual(firstActive);
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it('verwendet bei einer gespeicherten Archivansicht das erste aktive Konto', async () => {
    localStorage.setItem('flipbase_active_workspace_id', archived.id);
    const service = setup();

    await service.ensureLoaded();

    expect(service.currentWorkspace()).toEqual(firstActive);
    expect(localStorage.getItem('flipbase_active_workspace_id')).toBe(archived.id);
  });

  it('ignoriert die alte nutzerübergreifende Auswahl', async () => {
    localStorage.setItem('flipbase_active_workspace_id', selectedActive.id);
    sessionStorage.setItem('flipbase_workspace:user-b', selectedActive.id);
    const service = setup();
    await service.ensureLoaded();
    expect(service.currentWorkspace()).toEqual(firstActive);
    sessionStorage.removeItem('flipbase_workspace:user-b');
  });

  it('behält ein bestätigtes aktives Konto nur im selben Tab und für dieselbe Person', async () => {
    sessionStorage.setItem('flipbase_workspace:user-a', selectedActive.id);
    const service = setup();

    await service.ensureLoaded();

    expect(service.currentWorkspace()).toEqual(selectedActive);
  });
  it('ignoriert einen gespeicherten Eintrag ohne bestätigten Zugang', async () => {
    localStorage.setItem('flipbase_active_workspace_id', selectedActive.id);
    const service = setup([firstActive.id]);
    await service.ensureLoaded();
    expect(service.currentWorkspace()).toEqual(firstActive);
    expect(localStorage.getItem('flipbase_active_workspace_id')).toBe(selectedActive.id);
  });
});
