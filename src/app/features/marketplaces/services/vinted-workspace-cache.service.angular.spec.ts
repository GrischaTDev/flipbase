import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../core/services/supabase.service';
import { VintedWorkspaceCacheService } from './vinted-workspace-cache.service';

afterEach(() => TestBed.resetTestingModule());

describe('VintedWorkspaceCacheService', () => {
  it('behält Ansichtsdaten bei Token-Erneuerung und leert sie bei Abmeldung oder Nutzerwechsel', () => {
    let notifyAuth:
      ((event: string, session: { user?: { id?: string } } | null) => void) | undefined;
    const unsubscribe = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: {
              auth: {
                onAuthStateChange: (
                  callback: (event: string, session: { user?: { id?: string } } | null) => void,
                ) => {
                  notifyAuth = callback;
                  return { data: { subscription: { unsubscribe } } };
                },
              },
            },
          },
        },
      ],
    });

    const cache = TestBed.inject(VintedWorkspaceCacheService);
    const contextA = JSON.stringify(['user-1', 'ws-1']);
    const contextB = JSON.stringify(['user-1', 'ws-2']);

    cache.setCloudCapacity('user-1', 'ws-1', { used: 1, free: 4 });
    cache.setCloudCapacity('user-1', 'ws-2', { used: 0, free: 2 });
    cache.setCloudSetupAvailability(contextA, true);
    cache.setCloudSetupAvailability(contextB, false);

    // Workspaces derselben Nutzerin bleiben getrennt.
    expect(cache.getCloudCapacity('user-1', 'ws-1')).toEqual({ used: 1, free: 4 });
    expect(cache.getCloudCapacity('user-1', 'ws-2')).toEqual({ used: 0, free: 2 });
    expect(cache.getCloudSetupAvailability(contextA)).toBe(true);
    expect(cache.getCloudSetupAvailability(contextB)).toBe(false);

    // Token-Refresh derselben Nutzerin leert den Cache nicht.
    notifyAuth?.('INITIAL_SESSION', { user: { id: 'user-1' } });
    notifyAuth?.('TOKEN_REFRESHED', { user: { id: 'user-1' } });
    expect(cache.getCloudCapacity('user-1', 'ws-1')).toEqual({ used: 1, free: 4 });
    expect(cache.getCloudSetupAvailability(contextA)).toBe(true);

    // clearContext entfernt nur den betroffenen Workspace-Kontext.
    cache.clearContext(contextA);
    expect(cache.getCloudSetupAvailability(contextA)).toBeNull();
    expect(cache.getCloudSetupAvailability(contextB)).toBe(false);

    // Abmeldung leert alle gecachten Ansichten.
    notifyAuth?.('SIGNED_OUT', null);
    expect(cache.getCloudCapacity('user-1', 'ws-1')).toBeNull();
    expect(cache.getCloudCapacity('user-1', 'ws-2')).toBeNull();
    expect(cache.getCloudSetupAvailability(contextB)).toBeNull();

    // Nutzerwechsel leert den Cache ebenfalls vollständig.
    cache.setCloudCapacity('user-1', 'ws-1', { used: 1, free: 4 });
    notifyAuth?.('SIGNED_IN', { user: { id: 'user-2' } });
    expect(cache.getCloudCapacity('user-1', 'ws-1')).toBeNull();
  });
});
