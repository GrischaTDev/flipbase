import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ChildrenOutletContexts, Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PushNavigationService } from './push-navigation.service';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';
import { WorkspaceAccessService } from './workspace-access.service';
import { UnsavedEntryLockService } from './unsaved-entry-lock.service';

const userId = '11111111-1111-4111-8111-111111111111';
const workspaceId = '22222222-2222-4222-8222-222222222222';
const payload = {
  version: 1,
  eventId: '33333333-3333-4333-8333-333333333333',
  workspaceId,
  category: 'test',
  title: 'Flipbase',
  body: 'Test',
  target: { kind: 'settings' },
};
function setup(
  connection: { id: string; marketplace: string } | null = null,
  currentWorkspaceId = workspaceId,
  latestFavorite: { id: string } | null = null,
) {
  const currentUser = signal<{ id: string } | null>({ id: userId });
  const selectAccount = vi.fn(async () => undefined);
  const locked = signal(false);
  const currentWorkspace = signal({ id: currentWorkspaceId });
  const navigateByUrl = vi.fn(async () => true);
  const navigate = vi.fn(async () => true);
  const refresh = vi.fn(async () => [{ workspace_id: workspaceId, access_status: 'active' }]);
  const makeQuery = (data: unknown) => {
    const q = {
      select: vi.fn(() => q),
      eq: vi.fn(() => q),
      order: vi.fn(() => q),
      limit: vi.fn(() => q),
      maybeSingle: vi.fn(async () => ({ data, error: null })),
    };
    return q;
  };
  const query = makeQuery(connection);
  const favoriteQuery = makeQuery(latestFavorite);
  const from = vi.fn((table: string) =>
    table === 'marketplace_native_favorite_notifications' ? favoriteQuery : query,
  );
  TestBed.configureTestingModule({
    providers: [
      PushNavigationService,
      { provide: AuthService, useValue: { currentUser, sessionReady: Promise.resolve() } },
      { provide: SupabaseService, useValue: { client: { from } } },
      {
        provide: WorkspaceService,
        useValue: { selectAccount, currentWorkspace, ensureLoaded: vi.fn(async () => undefined) },
      },
      { provide: WorkspaceAccessService, useValue: { refresh } },
      { provide: UnsavedEntryLockService, useValue: { locked } },
      { provide: ChildrenOutletContexts, useValue: null },
      { provide: Router, useValue: { navigateByUrl, navigate } },
    ],
  });
  return {
    selectAccount,
    service: TestBed.inject(PushNavigationService),
    currentUser,
    locked,
    navigateByUrl,
    navigate,
    refresh,
    from,
    query,
  };
}
beforeEach(() => sessionStorage.clear());
afterEach(() => TestBed.resetTestingModule());
describe('Authorized push navigation', () => {
  it('opens favorite chat draft after rechecking the Vinted connection in the authorized workspace', async () => {
    const connectionId = '55555555-5555-4555-8555-555555555555';
    const favoriteId = '77777777-7777-4777-8777-777777777777';
    const { service, query, navigateByUrl } = setup(
      { id: connectionId, marketplace: 'vinted' },
      workspaceId,
      { id: favoriteId },
    );
    service.enqueue({
      ...payload,
      category: 'favorite',
      target: { kind: 'vinted_favorites', connectionId },
    });
    expect(await service.openPending()).toBe(true);
    expect(query.eq).toHaveBeenCalledWith('workspace_id', workspaceId);
    expect(query.eq).toHaveBeenCalledWith('id', connectionId);
    expect(navigateByUrl).toHaveBeenCalledWith(
      `/marketplaces/vinted/messages?connectionId=${connectionId}&favoriteId=${favoriteId}`,
    );
  });
  it('falls back to the Vinted inbox instead of listings when no native favorite exists', async () => {
    const connectionId = '55555555-5555-4555-8555-555555555555';
    const { service, navigateByUrl } = setup({ id: connectionId, marketplace: 'vinted' });
    service.enqueue({
      ...payload,
      category: 'favorite',
      target: { kind: 'vinted_favorites', connectionId },
    });
    expect(await service.openPending()).toBe(true);
    expect(navigateByUrl).toHaveBeenCalledWith(
      `/marketplaces/vinted/messages?connectionId=${connectionId}`,
    );
  });
  it('keeps favorites pending after connection access is revoked', async () => {
    const { service, navigateByUrl } = setup();
    service.enqueue({
      ...payload,
      category: 'favorite',
      target: { kind: 'vinted_favorites', connectionId: workspaceId },
    });
    expect(await service.openPending()).toBe(false);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(service.pending()).not.toBeNull();
  });
  it('retains a newer notification arriving while the router completes the first target', async () => {
    const { service, navigateByUrl } = setup();
    let finish: (result: boolean) => void = () => undefined;
    navigateByUrl.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    service.enqueue(payload);
    const opened = service.openPending();
    await vi.waitFor(() => expect(navigateByUrl).toHaveBeenCalledOnce());
    const next = { ...payload, eventId: '66666666-6666-4666-8666-666666666666' };
    service.enqueue(next);
    finish(true);
    expect(await opened).toBe(true);
    expect(service.pending()?.eventId).toBe(next.eventId);
    expect(service.restore()).toBe(true);
    expect(service.pending()?.eventId).toBe(next.eventId);
  });
  it('retains the target without querying or switching an open entry', async () => {
    const { service, locked, refresh, navigateByUrl } = setup();
    locked.set(true);
    service.enqueue(payload);
    expect(await service.openPending()).toBe(false);
    expect(service.pending()?.eventId).toBe(payload.eventId);
    expect(refresh).not.toHaveBeenCalled();
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
  it('rechecks the lock after asynchronous rights checks', async () => {
    const { service, locked, refresh, navigateByUrl } = setup();
    refresh.mockImplementationOnce(async () => {
      locked.set(true);
      return [{ workspace_id: workspaceId, access_status: 'active' }];
    });
    service.enqueue(payload);
    expect(await service.openPending()).toBe(false);
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
  it('rejects revoked workspace access and another login', async () => {
    const { service, refresh, currentUser, navigateByUrl } = setup();
    service.enqueue(payload);
    refresh.mockResolvedValueOnce([]);
    expect(await service.openPending()).toBe(false);
    currentUser.set({ id: '55555555-5555-4555-8555-555555555555' });
    expect(await service.openPending()).toBe(false);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(service.pending()).toBeNull();
  });
  it('opens a checked target of the current account', async () => {
    const { service, navigateByUrl } = setup();
    service.enqueue(payload);
    expect(await service.openPending()).toBe(true);
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/notifications');
    expect(service.pending()).toBeNull();
  });
  it('öffnet das Ziel erst im bestätigten anderen Konto', async () => {
    const { service, navigateByUrl, selectAccount } = setup(
      null,
      '44444444-4444-4444-8444-444444444444',
    );
    service.enqueue(payload);
    expect(await service.openPending()).toBe(true);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(selectAccount).toHaveBeenCalledWith(workspaceId, '/settings/notifications');
  });
  it('wechselt nach Entzug nicht in das frühere Konto', async () => {
    const { service, selectAccount, refresh } = setup(null, '44444444-4444-4444-8444-444444444444');
    refresh.mockResolvedValue([]);
    service.enqueue(payload);
    expect(await service.openPending()).toBe(false);
    expect(selectAccount).not.toHaveBeenCalled();
  });
  it('preserves the structured target through login and reload without trusting a URL', async () => {
    const { service, currentUser, navigate } = setup();
    currentUser.set(null);
    service.enqueue(payload);
    expect(await service.openPending()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: { redirectTo: '/push/open' },
    });
    service.pending.set(null);
    expect(service.restore()).toBe(true);
    expect(
      service.enqueue({ ...payload, target: { kind: 'settings', url: 'https://evil.test' } }),
    ).toBe(false);
    expect(service.pending()?.target).toEqual({ kind: 'settings' });
  });
});
