import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { CustomerCloudAccountsService } from '../../services/customer-cloud-accounts.service';
import { PlatformUserService } from '../../services/platform-user.service';
import { ProxyAdminComponent, type ProxyCostSummary } from './proxy-admin.component';

async function renderProxyAdmin(costs: ProxyCostSummary | null) {
  TestBed.overrideProvider(CustomerCloudAccountsService, {
    useValue: {
      proxy: vi.fn(async () => ({
        canBuy: true,
        canManage: true,
        costs,
        history: [],
        ips: [
          {
            id: 12,
            owner: null,
            capacity: 2,
            address: '192.0.2.21',
            created: '2026-12-01T10:00:00Z',
            expires: '2099-01-03T10:00:00Z',
            paidUntil: '2099-01-03',
            tariffCents: 425,
            enabled: true,
            retired: false,
            managed: true,
            busy: false,
            renewal: true,
            accounts: [],
          },
        ],
      })),
    },
  });
  await TestBed.configureTestingModule({
    imports: [ProxyAdminComponent],
    providers: [
      provideRouter([]),
      { provide: PlatformUserService, useValue: { list: vi.fn(async () => []) } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ProxyAdminComponent);
  fixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ProxyAdminComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: ProxyAdminComponent,
        path: 'src/app/features/platform-admin/pages/proxy-admin/proxy-admin.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  it('nutzt im IP-Bestand die einheitliche Toolbar-Höhe und trennt aktive Verlängerungen von auslaufenden Verträgen', async () => {
    const element = await renderProxyAdmin({
      activeContracts: 7,
      renewingContracts: 3,
      totalCents: null,
      nextRenewalCents: 1200,
      incomplete: false,
    });

    const searchInput = element.querySelector<HTMLInputElement>(
      'input[aria-label="IP, Kunde oder Konto"]',
    );
    expect(searchInput?.className).toContain('h-7');
    expect(element.querySelector('[data-proxy-costs-next]')?.textContent).toContain('12.00');
    expect(element.querySelector('[data-proxy-costs-expiring]')?.textContent).toContain(
      '4 Verträge laufen aus',
    );
    expect(element.textContent).toContain('30-Tage-Tarif');
    expect(element.textContent).not.toContain('WF Clients');
  });

  it('zeigt bei unvollständigem Anbieterabgleich einen Hinweis statt Summen', async () => {
    const element = await renderProxyAdmin({
      activeContracts: 0,
      renewingContracts: 0,
      totalCents: null,
      nextRenewalCents: null,
      incomplete: true,
    });

    expect(element.querySelector('[data-proxy-costs-next]')?.textContent?.trim()).toBe('–');
    expect(element.querySelector('[data-proxy-costs]')?.textContent).toContain(
      'Der Anbieterabgleich ist noch unvollständig',
    );
  });
});
