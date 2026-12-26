import '@angular/compiler';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import type { InventoryItem, Purchase, Sale, Workspace } from '../../core/models/flipbase.models';
import { AnalyticsService } from './services/analytics.service';
import { InventoryService } from '../../core/services/inventory.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalesService } from '../../core/services/sales.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { AnalyticsComponent } from './analytics.component';

let restoreBindings: (() => void) | undefined;
beforeAll(async () => {
  registerLocaleData(localeDe);
  restoreBindings = await prepareMarketplaceRendering([
    { type: AnalyticsComponent, path: 'src/app/features/analytics/analytics.component.ts' },
  ]);
});
afterEach(() => TestBed.resetTestingModule());
afterAll(() => restoreBindings?.());

const workspace: Workspace = {
  id: 'ws-1',
  name: 'Bekannter Workspace',
  min_roi_percent: 0,
  min_profit_amount: 0,
};
const known: Sale = {
  id: 'known',
  workspace_id: workspace.id,
  platform: 'direct',
  sale_date: '2026-09-13',
  sale_price: 80,
  platform_fee: 0,
  shipping_cost: 0,
  packaging_cost: 0,
  other_costs: 0,
  net_profit: 30,
  roi: 60,
  holding_duration_days: 4,
};
const open: Sale = {
  ...known,
  id: 'open',
  workspace_id: 'ws-2',
  sale_price: 50,
  net_profit: null,
  roi: null,
};
const item: InventoryItem = {
  id: 'content',
  workspace_id: 'ws-2',
  title: 'Paketinhalt',
  condition: 'used',
  status: 'ready',
  allocated_purchase_cost: null,
};

function setup(initialSales: Sale[] = [known, open], initialItems: InventoryItem[] = [item]) {
  const sales = signal(initialSales);
  const items = signal(initialItems);
  const loadedWorkspaceId = signal<string | null>(workspace.id);
  const loadError = signal<Error | null>(null);
  const loadSales = vi.fn();
  const loadPurchases = vi.fn();
  const loadInventory = vi.fn();
  const otherList = {
    loadedWorkspaceId: signal<string | null>(workspace.id),
    loadError: signal<Error | null>(null),
    keepAllLoaded: vi.fn(),
  };
  const workspaceService = Object.create(WorkspaceService.prototype) as WorkspaceService;
  Object.assign(workspaceService, {
    currentWorkspace: signal(workspace),
  });
  TestBed.configureTestingModule({
    imports: [AnalyticsComponent],
    providers: [
      AnalyticsService,
      {
        provide: SalesService,
        useValue: { sales, loadedWorkspaceId, loadError, loadSales, keepAllLoaded: vi.fn() },
      },
      { provide: InventoryService, useValue: { items, ...otherList, loadInventory } },
      {
        provide: PurchaseService,
        useValue: { purchases: signal<Purchase[]>([]), ...otherList, loadPurchases },
      },
      { provide: WorkspaceService, useValue: workspaceService },
    ],
  });
  const fixture = TestBed.createComponent(AnalyticsComponent);
  fixture.componentInstance.setTimeRange('all');
  fixture.detectChanges();
  return {
    fixture,
    sales,
    items,
    loadedWorkspaceId,
    loadError,
    loadSales,
    loadPurchases,
    loadInventory,
    otherList,
    host: fixture.nativeElement as HTMLElement,
  };
}

function cardText(host: HTMLElement, label: string): string {
  const target = [...host.querySelectorAll('span, strong, app-summary-metric h2')].find(
    (node) => node.textContent?.trim() === label,
  );
  expect(target, label).toBeDefined();
  return (target!.closest('app-summary-metric') ?? target!.closest('app-card'))!.textContent ?? '';
}

describe('Analytics: offene Kosten bis zur sichtbaren Auswertung', () => {
  it('sortiert nach Gewinn und berücksichtigt Teilerstattungen auch in den Wochentagen', () => {
    const { fixture, sales } = setup();
    sales.set([
      { ...known, id: 'small', net_profit: 5, sale_price: 40, refund_amount: 10 },
      known,
      { ...known, id: 'void', voided_at: '2026-03-20' },
    ]);
    const component = fixture.componentInstance;
    expect(component.topSales().map((row) => row.id)).toEqual([known.id, 'small']);
    expect(component.totalRevenue()).toBe(110);
    expect(component.salesHeatmap().reduce((sum, d) => sum + d.totalRevenue, 0)).toBe(110);
  });
  it('zeigt gemischte Kennzahlen und Einzelgewinne offen, erhält Umsatz und echte Nullwerte', () => {
    const { fixture, sales, host } = setup();
    expect(fixture.componentInstance.totalRevenue()).toBe(130);
    expect(fixture.componentInstance.totalNetProfit()).toBeNull();
    expect(fixture.componentInstance.avgRoi()).toBeNull();
    expect(cardText(host, 'Verkaufsgewinn')).toContain('Zu prüfen');
    expect(cardText(host, 'Ø Rendite')).toContain('Zu prüfen');
    expect(host.textContent).toContain('ROI: Offen');
    expect(host.textContent).not.toMatch(/Offen%|\+Offen/);
    sales.set([{ ...known, sale_price: 0, net_profit: 0, roi: 0 }]);
    fixture.detectChanges();
    expect(fixture.componentInstance.totalNetProfit()).toBe(0);
    expect(cardText(host, 'Verkaufsgewinn')).toContain('0,00');
    expect(cardText(host, 'Ø Rendite')).toContain('0 %');
    expect(cardText(host, 'Verkaufsgewinn')).not.toContain('Zu prüfen');
  });

  it.each(['platforms', 'velocity', 'categories'] as const)(
    'zeigt offene Gruppenergebnisse im Bereich %s',
    (section) => {
      const { fixture, host } = setup();
      fixture.componentInstance.setSection(section);
      fixture.detectChanges();
      const content =
        section === 'velocity'
          ? cardText(host, 'Schnelldreher (< 7 Tage)')
          : host.querySelector('tbody')?.textContent;
      expect(content).toContain('Offen');
      expect(host.textContent).not.toMatch(/Offen%|\+Offen/);
    },
  );

  it('kennzeichnet eine Kohorte mit fehlender Kostenbasis ausdrücklich als offen', () => {
    const { fixture, host } = setup();
    fixture.componentInstance.setSection('cohorts');
    fixture.detectChanges();
    expect(host.textContent).toContain('Ergebnis offen');
    expect(host.textContent).not.toContain('Break-Even erreicht');
  });

  it('zeigt ohne vollständige Verkäufe keine Summen, sondern Ladezustand oder Fehler', () => {
    const { fixture, host, loadedWorkspaceId, loadError, loadSales } = setup([known]);
    expect(host.querySelector('section[aria-label="Aktuelle Auswertung"]')).not.toBeNull();

    loadedWorkspaceId.set(null);
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('geladen');
    expect(host.querySelector('section[aria-label="Aktuelle Auswertung"]')).toBeNull();
    expect(host.textContent).not.toMatch(/€|Verkauf im Zeitraum/);

    loadError.set(new Error('offline'));
    fixture.detectChanges();
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Verkäufe konnten nicht geladen werden');
    expect(host.textContent).not.toMatch(/€|Verkauf im Zeitraum/);
    alert?.querySelector('button')?.click();
    expect(loadSales).toHaveBeenCalledWith(workspace.id);
  });

  it('wartet auch auf vollständige Einkäufe und Artikel', () => {
    const { fixture, host, otherList, loadPurchases, loadInventory } = setup([known]);
    otherList.loadedWorkspaceId.set(null);
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('geladen');
    expect(host.textContent).not.toMatch(/€|Verkauf im Zeitraum/);

    otherList.loadError.set(new Error('offline'));
    fixture.detectChanges();
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Einkäufe konnten nicht geladen werden');
    alert?.querySelector('button')?.click();
    expect(loadPurchases).toHaveBeenCalledWith(workspace.id);
    expect(loadInventory).toHaveBeenCalledWith(workspace.id);
  });

  it('vertraut keinem Gewinn bei offenem Snapshot und lässt retournierte/stornierte Vorgänge weg', () => {
    const stale = { ...known, cost_basis_status: 'unknown' as const };
    const { fixture, sales } = setup([stale]);
    expect(fixture.componentInstance.totalNetProfit()).toBeNull();
    expect(fixture.componentInstance.saleProfit(stale)).toBeNull();
    sales.set([
      { ...stale, returned_at: '2026-09-14' },
      { ...stale, id: 'void', voided_at: '2026-09-14' },
    ]);
    expect(fixture.componentInstance.totalRevenue()).toBe(0);
    expect(fixture.componentInstance.totalNetProfit()).toBe(0);
  });

  it.each([
    { profit: 30, color: 'text-fb-success' },
    { profit: -10, color: 'text-fb-finance-negative' },
    { profit: 0, color: 'text-fb-text-primary' },
    { profit: null, color: 'text-fb-text-primary' },
  ])('färbt Gewinn $profit in Analysetabellen passend', ({ profit, color }) => {
    for (const [section, column] of [
      ['platforms', 6],
      ['categories', 5],
    ] as const) {
      const { fixture, host } = setup([{ ...known, net_profit: profit }], []);
      fixture.componentInstance.setSection(section);
      fixture.detectChanges();
      const row = host.querySelector('tbody tr');
      const cell = row?.querySelector(`td:nth-child(${column})`);
      expect(cell, `${section}: Gewinnspalte fehlt`).not.toBeNull();
      expect(cell?.classList.contains(color), `${section}: ${profit}`).toBe(true);
      if (section === 'platforms') {
        expect(
          row?.querySelector('td:nth-child(4)')?.classList.contains('text-fb-text-secondary'),
        ).toBe(true);
      }
      TestBed.resetTestingModule();
    }
  });
});
