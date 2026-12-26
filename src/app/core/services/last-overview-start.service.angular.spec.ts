import '@angular/compiler';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type GuardResult, Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastService } from '../../shared/components/toast/toast.service';
import { checkBehindLastOverview } from '../guards/check-behind-last-overview';
import { readLastOverview, saveLastOverview } from '../utils/last-overview-storage';
import { AuthService } from './auth.service';
import { LastOverviewStartService } from './last-overview-start.service';
import { PwaUpdateService } from './pwa-update.service';
import { SupabaseService } from './supabase.service';

class TestPageComponent {}
Component({ selector: 'app-test-page', template: '' })(TestPageComponent);

const period = {
  sales: 1,
  salesWithoutCost: 0,
  revenue: 10,
  grossProfit: 5,
  buckets: [],
  platforms: [],
};

describe('App-Start mit dem letzten Stand der Übersicht', () => {
  const currentUser = signal<{ id: string } | null>(null);
  const storedUserId = vi.fn<() => string | null>();
  const startupPending = signal(false);
  const info = vi.fn();
  const reload = vi.fn();
  /** Laufende Zugangsprüfungen in der Reihenfolge ihres Aufrufs. */
  let checks: { finish: (result: GuardResult) => void; fail: () => void }[];
  let router: Router;
  let start: LastOverviewStartService;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('location', { reload });
    reload.mockReset();
    info.mockReset();
    localStorage.clear();
    sessionStorage.clear();
    currentUser.set(null);
    startupPending.set(false);
    storedUserId.mockReturnValue('user-1');
    checks = [];
    saveLastOverview({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      role: 'owner',
      permissions: '[]',
      shop: true,
      savedAt: Date.now(),
      range: 'last_7_days',
      platform: 'all',
      today: '2026-12-26',
      marketplaces: ['vinted'],
      data: {
        current: period,
        previous: period,
        rows: [],
        hasSales: true,
        soldPlatforms: [],
        purchaseDrafts: 0,
        openPackages: [],
      },
    });
    const guard = checkBehindLastOverview(
      () =>
        new Promise((finish, reject) =>
          checks.push({ finish, fail: () => reject(new Error('Netzfehler')) }),
        ),
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
          { path: 'auth/login', component: TestPageComponent },
          {
            path: '',
            canActivate: [guard],
            canActivateChild: [guard],
            children: [
              { path: 'dashboard', component: TestPageComponent },
              { path: 'sales', component: TestPageComponent },
            ],
          },
        ]),
        { provide: AuthService, useValue: { currentUser } },
        { provide: SupabaseService, useValue: { storedUserId } },
        { provide: PwaUpdateService, useValue: { startupPending } },
        { provide: ToastService, useValue: { info } },
      ],
    });
    router = TestBed.inject(Router);
    start = TestBed.inject(LastOverviewStartService);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const settle = async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };

  /** Öffnet die App, ohne dass eine Prüfung rechtzeitig fertig wird. */
  const open = async (url = '/dashboard') => {
    const opened = router.navigateByUrl(url);
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    await settle();
    vi.advanceTimersByTime(50);
    return opened;
  };

  it('öffnet die Seite sofort, aber gesperrt, bis jede Prüfung bestätigt ist', async () => {
    expect(await open('/')).toBe(true);
    expect(router.url).toBe('/dashboard');
    expect(checks).toHaveLength(2);
    expect(start.locked()).toBe(true);
    expect(start.overview()?.workspaceId).toBe('workspace-1');

    checks[0].finish(true);
    await settle();
    expect(start.locked()).toBe(true);
    currentUser.set({ id: 'user-1' });
    startupPending.set(true);
    checks[1].finish(true);
    await settle();
    // Die Updateprüfung darf die App noch neu laden.
    expect(start.checking()).toBe(false);
    expect(start.unconfirmed()).toBe(false);
    expect(start.locked()).toBe(true);
    startupPending.set(false);
    expect(start.locked()).toBe(false);
    expect(start.overview()?.shop).toBe(true);
    currentUser.set(null);
    expect(start.overview()).toBeNull();
  });

  it('öffnet die Seite bestätigt, wenn die Prüfungen mit ihrem Code fertig sind', async () => {
    currentUser.set({ id: 'user-1' });
    const opened = router.navigateByUrl('/dashboard');
    for (const index of [0, 1]) {
      await vi.waitFor(() => expect(checks).toHaveLength(index + 1));
      checks[index].finish(true);
    }
    expect(await opened).toBe(true);
    expect(start.unconfirmed()).toBe(false);
    expect(start.locked()).toBe(false);
    expect(start.overview()?.shop).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect(info).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('folgt einer rechtzeitigen Ablehnung wie sonst', async () => {
    void router.navigateByUrl('/dashboard');
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    checks[0].finish(router.createUrlTree(['/auth/login']));
    await vi.waitFor(() => expect(router.url).toBe('/auth/login'));
    expect(readLastOverview('user-1')).toBeNull();
    expect(start.overview()).toBeNull();
    expect(start.locked()).toBe(false);
  });

  it('entfernt die Werte sofort und dauerhaft, wenn eine Prüfung den Zugang ablehnt', async () => {
    await open();
    let openedWhileLeaving = false;
    const events = router.events.subscribe(() => (openedWhileLeaving ||= !start.unconfirmed()));
    checks[0].finish(true);
    checks[1].finish(router.createUrlTree(['/auth/login']));
    await settle();
    expect(start.overview()).toBeNull();
    expect(readLastOverview('user-1')).toBeNull();
    await vi.waitFor(() => expect(router.url).toBe('/auth/login'));
    events.unsubscribe();
    // Bis zum Verlassen lädt und bucht die Übersicht nichts.
    expect(openedWhileLeaving).toBe(false);
    expect(start.locked()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(['fail', 'finish'] as const)(
    'startet ohne bestätigte Antwort neu und wartet dann auf die Prüfung: %s',
    async (outcome) => {
      await open();
      checks[0][outcome](false);
      await settle();
      expect(start.overview()).toBeNull();
      expect(start.locked()).toBe(true);
      expect(reload).toHaveBeenCalledOnce();
      checks[1].finish(true);
      await settle();
      expect(start.locked()).toBe(true);
      expect(sessionStorage).toHaveLength(1);
    },
  );

  it('meldet eine langsame Prüfung und gibt nach 30 Sekunden auf', async () => {
    await open();
    vi.advanceTimersByTime(10_000);
    expect(info).toHaveBeenCalledOnce();
    expect(start.checking()).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(reload).toHaveBeenCalledOnce();
    expect(start.overview()).toBeNull();
  });

  it.each([
    ['ohne gespeicherte Anmeldung', () => storedUserId.mockReturnValue(null)],
    ['mit der Anmeldung einer anderen Person', () => storedUserId.mockReturnValue('user-2')],
    ['ohne gespeicherten Stand', () => localStorage.clear()],
    [
      'ohne Verbindung',
      () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValueOnce(false) && undefined,
    ],
    [
      'nach einer gescheiterten Prüfung',
      () => sessionStorage.setItem('flipbase_last_overview_check_first', '1'),
    ],
  ])('wartet %s auf die Prüfung', async (_name, prepare) => {
    prepare();
    const opened = vi.fn();
    void router.navigateByUrl('/dashboard').then(opened);
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    await settle();
    expect(opened).not.toHaveBeenCalled();
    expect(start.locked()).toBe(false);
  });

  it.each(['/sales', '/dashboard?discord=connected'])(
    'öffnet %s nie vor der Prüfung',
    async (url) => {
      void router.navigateByUrl(url);
      await vi.waitFor(() => expect(checks).toHaveLength(1));
      await settle();
      expect(router.url).toBe('/');
    },
  );

  it('gilt nicht für spätere Seitenwechsel', async () => {
    await router.navigateByUrl('/auth/login');
    void router.navigateByUrl('/dashboard');
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    await settle();
    expect(router.url).toBe('/auth/login');
  });
});
