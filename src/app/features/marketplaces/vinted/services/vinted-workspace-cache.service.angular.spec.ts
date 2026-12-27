import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { SupabaseService } from '../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { VintedWorkspaceCacheService } from './vinted-workspace-cache.service';
import { createMarketplaceFixtures } from '../../shared/testing/marketplace-fixtures';

afterEach(() => TestBed.resetTestingModule());

describe('VintedWorkspaceCacheService', () => {
  it('teilt nur laufende Abrufe desselben Kontexts und signalisiert tatsächliche Kontoänderungen', async () => {
    const cache = TestBed.inject(VintedWorkspaceCacheService);
    const access = {};
    cache.bindReadContext(access);
    const read = vi.fn(async () => 'ok');
    const first = cache.readOnce(['test', 'a'], read);
    expect(cache.readOnce(['test', 'a'], read)).toBe(first);
    expect(cache.readOnce(['test', 'b'], read)).not.toBe(first);
    const [account] = createMarketplaceFixtures().connections;
    cache.setConnections('a', { canManage: true, connections: [account] });
    const revision = cache.connectionRevision();
    cache.setConnections('a', { canManage: true, connections: [{ ...account }] });
    expect(cache.connectionRevision()).toBe(revision);
    cache.setConnections('a', { canManage: true, connections: [] });
    expect(cache.connectionRevision()).toBe(revision + 1);
    cache.setListingDrafts('a', { rows: [], cursor: null, pages: 1 });
    cache.bindReadContext(access);
    expect(cache.getListingDrafts('a')?.rows).toEqual([]);
    cache.bindReadContext({});
    expect(cache.getListingDrafts('a')).toBeNull();
    expect(cache.readOnce(['test', 'a'], read)).not.toBe(first);
    await first;
    expect(read).toHaveBeenCalledTimes(3);
  });
  it('behält Ansichtsdaten bei Token-Erneuerung und leert sie bei Abmeldung oder Nutzerwechsel', () => {
    let notifyAuth:
      ((event: string, session: { user?: { id?: string } } | null) => void) | undefined;
    const unsubscribe = vi.fn();
    const currentUser = signal<{ id: string } | null>({ id: 'user-1' });
    const readContext = signal<object | null>({ workspaceId: 'ws-1' });
    localStorage.clear();

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser } },
        { provide: WorkspaceService, useValue: { readContext } },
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
    currentUser.set(null);
    readContext.set(null);
    expect(cache.getCloudCapacity('user-1', 'ws-1')).toBeNull();
    expect(cache.getCloudCapacity('user-1', 'ws-2')).toBeNull();
    expect(cache.getCloudSetupAvailability(contextB)).toBeNull();

    // Nutzerwechsel leert den Cache ebenfalls vollständig.
    cache.setCloudCapacity('user-1', 'ws-1', { used: 1, free: 4 });
    notifyAuth?.('SIGNED_IN', { user: { id: 'user-2' } });
    expect(cache.getCloudCapacity('user-1', 'ws-1')).toBeNull();
  });
});
