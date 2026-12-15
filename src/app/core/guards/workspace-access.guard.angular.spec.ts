import { Injector, runInInjectionContext, signal } from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceAccessService } from '../services/workspace-access.service';
import { WorkspaceService } from '../services/workspace.service';
import { workspaceAccessGuard } from './workspace-access.guard';
import { SupabaseService } from '../services/supabase.service';
import { SyncStatusService } from '../services/sync-status.service';
import { AuthService } from '../services/auth.service';
import { AppStartupService } from '../services/app-startup.service';
import { ToastService } from '../../shared/components/toast/toast.service';

describe('Kontozugang', () => {
  function setup(
    statuses: readonly { workspace_id: string; access_status: string }[],
    failure = false,
    authenticated = true,
  ) {
    const currentUser = signal<{ id: string } | null>(authenticated ? { id: 'user' } : null);
    const rows = [
      { id: 'expired', name: 'Alt' },
      { id: 'valid', name: 'Nutzbar' },
    ];
    const trackAccount = vi.fn();
    const failStartup = vi.fn();
    const connectionError = vi.fn();
    const refresh = vi.fn(() =>
      failure ? Promise.reject(new Error('Netzfehler')) : Promise.resolve(statuses),
    );
    const injector = Injector.create({
      providers: [
        {
          provide: AuthService,
          useValue: {
            sessionReady: Promise.resolve(),
            currentUser,
            isAuthenticated: () => !!currentUser(),
            canAccessApp: () => authenticated,
          },
        },
        { provide: AppStartupService, useValue: { failStartup } },
        { provide: ToastService, useValue: { toasts: () => [], error: connectionError } },
        {
          provide: WorkspaceAccessService,
          useValue: {
            refresh,
            trackAccount,
            verifiedUserId: () => currentUser()?.id,
            access: () => statuses,
          },
        },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: (table: string) => ({
                select: () =>
                  table === 'workspaces'
                    ? {
                        in: () => ({
                          order: () => ({ order: async () => ({ data: rows, error: null }) }),
                        }),
                      }
                    : {
                        eq: () => ({
                          eq: async () => ({
                            data: [{ workspace_id: 'valid', role: 'owner' }],
                            error: null,
                          }),
                        }),
                      },
              }),
            },
          },
        },
        { provide: SyncStatusService, useValue: new SyncStatusService() },
        { provide: WorkspaceService, useFactory: () => new WorkspaceService() },
        {
          provide: Router,
          useValue: {
            createUrlTree: (commands: string[]) => commands,
            parseUrl: (url: string) => url,
          },
        },
      ],
    });
    return {
      current: injector.get(WorkspaceService).currentWorkspace,
      currentUser,
      trackAccount,
      failStartup,
      connectionError,
      refresh,
      run: (url = '/') =>
        runInInjectionContext(injector, () =>
          workspaceAccessGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
        ),
    };
  }

  it('öffnet nur das aktive Konto einer bestehenden Mehrfachzuordnung', async () => {
    const test = setup([
      { workspace_id: 'expired', access_status: 'expired' },
      { workspace_id: 'valid', access_status: 'active' },
    ]);
    expect(await test.run()).toBe(true);
    expect(test.current()?.id).toBe('valid');
    expect(test.trackAccount).toHaveBeenCalledWith('valid');
  });

  it('behält den Ticketlink ohne aktives Konto auf der Kontoseite und gibt keine Adminseite frei', async () => {
    const test = setup([{ workspace_id: 'expired', access_status: 'ended' }]);
    expect(await test.run('/community/tickets?target=72')).toBe('/support/tickets?target=72');
    expect(await test.run('/admin/community/tickets?target=72')).toEqual(['/beta-ended']);
    expect(test.trackAccount).not.toHaveBeenCalled();
  });

  it.each([
    '/dashboard',
    '/purchases',
    '/plans/credits',
    '/plans/cloud-accounts',
    '/settings/account',
    '/settings/subscription?checkout=success',
  ])('öffnet bei Ablauf keine Geschäftsseite über %s', async (url) => {
    const test = setup([{ workspace_id: 'expired', access_status: 'expired' }]);
    expect(await test.run(url)).toEqual(['/beta-ended']);
    expect(test.trackAccount).not.toHaveBeenCalled();
  });

  it('zeigt bei fehlenden Kontodaten trotz aktivem Zugang kein Zugangsende', async () => {
    const test = setup([{ workspace_id: 'missing', access_status: 'active' }]);
    expect(await test.run('/dashboard')).toBe(false);
    expect(test.current()).toBeNull();
    expect(test.connectionError).toHaveBeenCalledOnce();
    expect(test.trackAccount).not.toHaveBeenCalled();
  });

  it('zeigt ohne aktives Konto die Zugangsseite', async () => {
    expect(await setup([{ workspace_id: 'expired', access_status: 'ended' }]).run()).toEqual([
      '/beta-ended',
    ]);
  });

  it('öffnet bei fehlgeschlagener Serverprüfung keine Geschäftsdaten', async () => {
    const test = setup([], true);
    expect(await test.run()).toBe(false);
    expect(test.failStartup).toHaveBeenCalledWith('navigation');
    expect(test.connectionError).toHaveBeenCalledOnce();
    expect(test.trackAccount).not.toHaveBeenCalled();
  });
  it('prüft ohne gültige Anmeldung keinen Kontozugang und zeigt keinen Verbindungsfehler', async () => {
    const test = setup([], true, false);
    expect(await test.run()).toEqual(['/auth/login']);
    expect(test.refresh).not.toHaveBeenCalled();
    expect(test.failStartup).not.toHaveBeenCalled();
    expect(test.connectionError).not.toHaveBeenCalled();
  });
  it('gibt eine nach der Abmeldung bestätigte Route nicht frei', async () => {
    const test = setup([{ workspace_id: 'valid', access_status: 'active' }]);
    test.refresh.mockImplementationOnce(async () => {
      test.currentUser.set(null);
      return [{ workspace_id: 'valid', access_status: 'active' }];
    });
    expect(await test.run('/dashboard')).toBe(false);
    expect(test.current()).toBeNull();
    expect(test.trackAccount).not.toHaveBeenCalled();
    expect(test.connectionError).not.toHaveBeenCalled();
  });
});
