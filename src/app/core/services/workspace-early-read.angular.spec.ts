import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { type WorkspaceAccess, WorkspaceAccessService } from './workspace-access.service';
import { WorkspaceService } from './workspace.service';

const row = (id: string) => ({
  id,
  name: `Konto ${id}`,
  min_roi_percent: 30,
  min_profit_amount: 15,
  archived_at: null,
});
const access = (id: string, status = 'active', member_role = 'owner'): WorkspaceAccess => ({
  workspace_id: id,
  access_status: status,
  member_role,
  ends_at: null,
  server_time: '2026-12-24T08:00:00.000Z',
});

function setup() {
  const currentUser = signal<{ id: string } | null>({ id: 'user-a' });
  const rows = signal<readonly WorkspaceAccess[]>([]);
  const verifiedUserId = signal<string | null>(null);
  const early = vi.fn(async () => ({
    data: [row('a')] as unknown[] | null,
    error: null as unknown,
  }));
  const confirmed = vi.fn(async () => ({ data: [row('a')], error: null }));
  const memberRole = vi.fn(async () => ({
    data: [{ workspace_id: 'a', role: 'member' }],
    error: null,
  }));
  const ordered = (read: () => unknown) => ({ order: () => ({ order: read }) });
  const from = (table: string) => ({
    select: () =>
      table === 'workspaces'
        ? { ...ordered(early), in: () => ordered(confirmed) }
        : { eq: () => ({ eq: memberRole }) },
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser } },
      { provide: SupabaseService, useValue: { client: { from } } },
      { provide: SyncStatusService, useValue: new SyncStatusService() },
      {
        provide: WorkspaceAccessService,
        useValue: { access: rows, verifiedUserId, trackAccount: vi.fn() },
      },
    ],
  });
  const service = TestBed.inject(WorkspaceService);
  TestBed.tick();
  const confirm = async (...values: WorkspaceAccess[]) => {
    rows.set(values);
    verifiedUserId.set(currentUser()?.id ?? null);
    TestBed.tick();
    await service.ensureLoaded();
  };
  return { service, currentUser, verifiedUserId, early, confirmed, memberRole, confirm };
}

describe('Konto während der Zugangsprüfung lesen', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('öffnet das Konto erst nach bestätigtem Zugang und fragt dann nichts mehr nach', async () => {
    const test = setup();
    expect(test.early).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(test.service.currentWorkspace()).toBeNull();
    await test.confirm(access('a', 'active', 'admin'));
    expect(test.service.currentWorkspace()?.id).toBe('a');
    expect(test.service.currentRole()).toBe('admin');
    expect(test.confirmed).not.toHaveBeenCalled();
    expect(test.memberRole).not.toHaveBeenCalled();
  });

  it.each(['expired', 'revoked', 'ended', 'pending'])(
    'öffnet ein gelesenes Konto mit dem Zugang %s nicht',
    async (status) => {
      const test = setup();
      await test.confirm(access('a', status));
      expect(test.service.currentWorkspace()).toBeNull();
      expect(test.service.currentRole()).toBeNull();
    },
  );

  it('öffnet nur das bestätigte von mehreren gelesenen Konten', async () => {
    const test = setup();
    test.early.mockResolvedValue({ data: [row('b'), row('a')], error: null });
    test.currentUser.set({ id: 'user-b' });
    TestBed.tick();
    await test.confirm(access('b', 'expired'), access('a'));
    expect(test.service.currentWorkspace()?.id).toBe('a');
  });

  it.each([
    ['einem Fehler', { data: null, error: new Error('offline') }],
    ['einem fehlenden Konto', { data: [row('b')], error: null }],
  ])('fragt nach %s regulär nach', async (_label, response) => {
    const test = setup();
    test.early.mockResolvedValue(response);
    test.currentUser.set({ id: 'user-b' });
    TestBed.tick();
    await test.confirm(access('a'));
    expect(test.confirmed).toHaveBeenCalledOnce();
    expect(test.service.currentWorkspace()?.id).toBe('a');
  });

  it('verwendet keine Kontoliste der vorherigen Person', async () => {
    const test = setup();
    test.currentUser.set({ id: 'user-b' });
    TestBed.tick();
    expect(test.early).toHaveBeenCalledTimes(2);
    test.currentUser.set(null);
    TestBed.tick();
    await test.confirm();
    expect(test.service.currentWorkspace()).toBeNull();
  });

  it('liest nach langer Zugangsprüfung erneut', async () => {
    vi.useFakeTimers();
    const test = setup();
    vi.advanceTimersByTime(10_001);
    await test.confirm(access('a'));
    expect(test.confirmed).toHaveBeenCalledOnce();
  });
});
