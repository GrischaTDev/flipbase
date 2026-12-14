import { Injector, runInInjectionContext, signal } from '@angular/core';
import { Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { WorkspaceAccessService } from '../../core/services/workspace-access.service';
import { expiredSubscriptionGuard } from './expired-subscription.guard';

function setup(status: string, eligible: boolean) {
  const user = signal({ id: 'initial' });
  const invoke = vi
    .fn()
    .mockResolvedValue({ data: { eligible, canBook: eligible, capacity: 1 }, error: null });
  const injector = Injector.create({
    providers: [
      {
        provide: AuthService,
        useValue: { sessionReady: Promise.resolve(), currentUser: user, canAccessApp: () => true },
      },
      {
        provide: WorkspaceAccessService,
        useValue: {
          hasActiveAccess: () => status === 'active',
          expired: () => status === 'expired' || status === 'ended',
          refresh: vi.fn().mockResolvedValue([]),
        },
      },
      { provide: SupabaseService, useValue: { client: { functions: { invoke } } } },
      { provide: Router, useValue: { createUrlTree: (commands: string[]) => commands } },
    ],
  });
  return {
    invoke,
    user,
    run: () =>
      runInInjectionContext(injector, () =>
        expiredSubscriptionGuard({}, [], {} as Parameters<typeof expiredSubscriptionGuard>[2]),
      ),
  };
}

describe('Tarife und Aborückkehr ohne aktiven Geschäftszugang', () => {
  it.each(['expired', 'ended'])(
    'lässt nur bestätigte Inhaber mit Status %s zur Buchung',
    async (status) => {
      const owner = setup(status, true);
      expect(await owner.run()).toBe(true);
      expect(owner.invoke).toHaveBeenCalledWith('cloud-billing', {
        body: { action: 'account_status' },
      });
      expect(await setup(status, false).run()).toEqual(['/beta-ended']);
    },
  );
  it.each(['revoked', 'suspended', 'pending', 'unknown'])(
    'öffnet bei %s keine Buchung',
    async (status) => {
      const test = setup(status, true);
      expect(await test.run()).toEqual(['/beta-ended']);
      expect(test.invoke).not.toHaveBeenCalled();
    },
  );
  it('überlässt aktive Zugänge dem geschützten App-Rahmen', async () => {
    const test = setup('active', true);
    expect(await test.run()).toBe(false);
    expect(test.invoke).not.toHaveBeenCalled();
  });
  it('verwirft Antworten nach Benutzerwechsel und bei fehlender Bestätigung', async () => {
    const test = setup('expired', true);
    test.invoke.mockImplementationOnce(async () => {
      test.user.set({ id: 'other' });
      return { data: { eligible: true, canBook: true, capacity: 1 }, error: null };
    });
    expect(await test.run()).toEqual(['/beta-ended']);
    test.invoke.mockRejectedValueOnce(new Error('offline'));
    expect(await test.run()).toEqual(['/beta-ended']);
    test.invoke.mockResolvedValueOnce({ data: { canBook: true, capacity: 1 }, error: null });
    expect(await test.run()).toEqual(['/beta-ended']);
  });
});
