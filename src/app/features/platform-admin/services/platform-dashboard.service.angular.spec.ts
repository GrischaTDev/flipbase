import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationSoundService } from '../../../core/services/notification-sound.service';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { PlatformDashboardService } from './platform-dashboard.service';
import { PlatformErrorLogService } from './platform-error-log.service';
import { PLATFORM_DASHBOARD_KEY, loadPlatformDashboard } from './platform-page-reads';

describe('PlatformDashboardService mit vorbereitetem Stand', () => {
  let unseenIds: number[];
  let online: (connected: boolean) => void;
  const row = (id: number) => ({ id, area: 'vinted_sync', occurredAt: new Date().toISOString() });
  const log = {
    operatorId: signal<string | null>('operator-1'),
    summary: vi.fn(async () => ({ unseenIds })),
    recent: vi.fn(async () => unseenIds.map(row)),
    markSeen: vi.fn(async () => undefined),
    connect: vi.fn((_: string, __: unknown, status: (connected: boolean) => void) => {
      online = status;
      return () => undefined;
    }),
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    unseenIds = [1];
    TestBed.configureTestingModule({
      providers: [
        PlatformDashboardService,
        { provide: PlatformErrorLogService, useValue: log },
        { provide: NotificationSoundService, useValue: { play: vi.fn() } },
        { provide: ToastService, useValue: { error: vi.fn() } },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  async function open(): Promise<PlatformDashboardService> {
    await TestBed.inject(PreparedReadService).prepare(
      PLATFORM_DASHBOARD_KEY,
      () => loadPlatformDashboard(TestBed.inject(PlatformErrorLogService)),
      () => true,
    );
    return TestBed.inject(PlatformDashboardService);
  }

  it('zeigt den Stand sofort und liest erst nach dem Verbinden erneut', async () => {
    const dashboard = await open();
    expect(dashboard.current()).toBe(true);
    expect(dashboard.live()).toBe(false);
    expect(log.summary).toHaveBeenCalledOnce();

    online(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(log.summary).toHaveBeenCalledTimes(2);
    expect(dashboard.live()).toBe(true);
    expect(dashboard.popup()).toBeNull();
  });

  it('meldet, was während des Verbindens dazukommt', async () => {
    const dashboard = await open();
    unseenIds = [2, 1];
    online(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(dashboard.popup()?.id).toBe(2);
  });
});
