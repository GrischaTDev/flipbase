import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { CustomerCloudAccountsService } from '../../services/customer-cloud-accounts.service';
import { PlatformErrorLogService } from '../../services/platform-error-log.service';
import { PlatformSystemService } from '../../services/platform-system.service';
import { PlatformOverviewComponent } from './platform-overview.component';

async function render(
  summary: () => Promise<unknown>,
  proxyResponse: () => Promise<unknown> = async () => ({ costs: null }),
) {
  TestBed.overrideProvider(CustomerCloudAccountsService, {
    useValue: { proxy: vi.fn(() => proxyResponse()) },
  });
  await TestBed.configureTestingModule({
    imports: [PlatformOverviewComponent],
    providers: [
      provideRouter([]),
      { provide: PlatformSystemService, useValue: { health: vi.fn(async () => null) } },
      {
        provide: PlatformErrorLogService,
        useValue: {
          operatorId: () => 'operator',
          connect: () => vi.fn(),
          recent: async () => [],
          markSeen: vi.fn().mockResolvedValue(undefined),
          summary: vi.fn(async () => ({
            history: { errors: [], warnings: [] },
            unseenIds: [],
            ...((await summary()) as object),
          })),
          list: vi.fn(async () => []),
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(PlatformOverviewComponent);
  fixture.detectChanges();
  // Das Laden startet im Konstruktor; erst danach stehen die Werte bereit.
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  fixture.detectChanges();
  return { element: fixture.nativeElement as HTMLElement, component: fixture.componentInstance };
}

describe('PlatformOverviewComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: PlatformOverviewComponent,
        path: 'src/app/features/platform-admin/pages/platform-overview/platform-overview.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt Fehler, offene Aufgaben und Performance-Vorschau direkt mit Links', async () => {
    const { element } = await render(
      async () => ({
        applications: 1,
        tickets: 2,
        errors: 3,
        warnings: 4,
        areas: [],
        subscriptions: {
          activeCount: 4,
          cancelingCount: 1,
          addonSeats: 2,
          monthlyRevenueCents: 11594,
        },
      }),
      async () => ({
        costs: {
          activeContracts: 7,
          renewingContracts: 3,
          totalCents: null,
          nextRenewalCents: 1200,
          incomplete: false,
        },
      }),
    );
    const value = (key: string) =>
      element.querySelector(`[data-metric="${key}"] .metric-value`)?.textContent?.trim();
    expect(value('applications')).toBe('1');
    expect(value('tickets')).toBe('2');
    expect(value('errors')).toBe('3');
    expect(value('warnings')).toBe('4');
    expect(value('active-subscriptions')).toBe('4');
    expect(value('monthly-revenue')).toContain('115,94');
    expect(value('proxy-costs')).toContain('12,00');
    expect(element.querySelector('[data-metric="proxy-costs"]')?.textContent).toContain(
      '3 verlängern sich · 4 laufen aus',
    );
    expect(element.textContent).not.toContain('WF Clients');
    expect(element.querySelector('a[href="/admin/community/tickets"]')).toBeTruthy();
    expect(element.querySelector('a[href="/admin/users/applications"]')).toBeTruthy();
    expect(element.querySelector('a[href="/admin/proxy-ips"]')).toBeTruthy();
    expect(element.querySelector('[data-platform-recent-activity]')).toBeNull();

    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });

  it('bleibt bei nicht erreichbarem Proxy-Stand nutzbar ohne Dashboard-Fehler', async () => {
    const { element, component } = await render(
      async () => ({
        applications: 0,
        tickets: 0,
        errors: 0,
        warnings: 0,
        areas: [],
      }),
      async () => {
        throw new Error('worker offline');
      },
    );
    expect(component.dashboard.unavailable()).toBe(false);
    expect(component.proxyCostsFailed()).toBe(true);
    expect(element.querySelector('[data-metric="proxy-costs"]')?.textContent).toContain(
      'Anbieterstand derzeit nicht verfügbar',
    );
  });

  it('meldet einen Ladefehler sichtbar', async () => {
    const { element } = await render(async () => {
      throw new Error('offline');
    });

    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Die Übersicht konnte nicht vollständig geladen werden.',
    );
  });
});
