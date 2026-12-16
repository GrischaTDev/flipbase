import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { CommunityApiService, communityNotification } from './community-api.service';

const notice = {
  id: 8,
  kind: 'ticket_reply',
  entity: '15',
  read: false,
  timestamp: '2026-12-15T07:00:00Z',
};

describe('Community-Glocke', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('unterscheidet persönliche Tickets, Support und Administration und erhält ältere Links', () => {
    const reply = { ...notice, messageId: 31 };
    expect(communityNotification({ ...reply, target: 'team' }).link).toBe(
      '/admin/community/tickets?target=15&message=31',
    );
    expect(communityNotification({ ...reply, target: 'team' }, true).link).toBe(
      '/team/community/tickets?target=15&message=31',
    );
    expect(communityNotification({ ...reply, target: 'tickets' }).link).toBe(
      '/community/tickets?target=15&message=31',
    );
    expect(communityNotification({ ...notice, target: 'direct' }).link).toBe(
      '/community/chat?target=15&direct=1',
    );
  });

  it('verwirft beim Nutzerwechsel alte Zähler, Berechtigungen und verspätete Antworten', async () => {
    const currentUser = signal({ id: 'first' });
    const data = {
      items: [{ ...notice, target: 'team' }],
      permissions: ['tickets'],
      unread: 1,
      unreadDirect: 59,
    };
    const rpc = vi.fn().mockResolvedValue({ data });
    const channel = { on: vi.fn().mockReturnThis(), subscribe: vi.fn() };
    const client = { rpc, channel: () => channel, removeChannel: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { currentUser } },
        { provide: SupabaseService, useValue: { client } },
        { provide: PlatformOperatorService, useValue: { syncPermissions: vi.fn() } },
      ],
    });
    const api = TestBed.inject(CommunityApiService);
    TestBed.tick();
    await api.reload();
    expect(api.unreadDirectCount()).toBe(59);
    expect(api.teamAccess()).toBe(true);
    expect(api.notifications()).toHaveLength(1);
    let resolve!: (result: { data: typeof data }) => void;
    const pending = new Promise((done) => (resolve = done));
    rpc
      .mockReturnValueOnce(pending)
      .mockResolvedValue({ data: { items: [], permissions: [], unread: 0 } });
    const old = api.reload();
    currentUser.set({ id: 'second' });
    TestBed.tick();
    expect(api.unreadDirectCount()).toBe(0);
    resolve({ data });
    await old;
    expect(api.teamAccess()).toBe(false);
    expect(api.unreadDirectCount()).toBe(0);
    expect(api.notifications()).toEqual([]);
  });
});
