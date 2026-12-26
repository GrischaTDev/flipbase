import '@angular/compiler';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import axe from 'axe-core';
import { of } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import type {
  DashboardSaleRow,
  InventoryItem,
  Sale,
  StockLot,
} from '../../core/models/flipbase.models';
import { SALE_PLATFORM_OPTIONS } from '../../core/config/sale-platform-options';
import { mergeSalePlatforms } from '../../core/models/sale-platforms';
import { AuthService } from '../../core/services/auth.service';
import { ExpenseService } from '../../core/services/expense.service';
import { FulfillmentService } from '../../core/services/fulfillment.service';
import { InventoryService } from '../../core/services/inventory.service';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { MediaService } from '../../core/services/media.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SalesService } from '../../core/services/sales.service';
import { StockService } from '../../core/services/stock.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { BetaDiscordService } from '../beta-discord/services/beta-discord.service';
import { VintedInboxUnreadCountStore } from '../marketplaces/services/vinted-inbox-unread-count.store';
import { EbaySaleActivityStore } from '../sales/services/ebay-sale-activity.store';
import { SaleDraftService } from '../sales/services/sale-draft.service';
import { DashboardComponent } from './dashboard.component';
import { DashboardPreferences } from './models/dashboard-preferences';
import { DashboardFocusStore } from './services/dashboard-focus.store';
import { DashboardPreferencesService } from './services/dashboard-preferences.service';
import { DashboardReportService } from './services/dashboard-report.service';

const trendPoint = {
  weekday: '',
  label: 'Sep',
  revenue: 0,
  'gross-profit': 0,
  margin: null,
  sales: 0,
};

const emptyReport: ReturnType<DashboardReportService['createReport']> = {
  grossProfit: 0,
  revenue: 0,
  revenueWithoutCost: 0,
  salesWithoutCostCount: 0,
  purchaseSpend: 0,
  purchaseCount: 0,
  sellingCosts: 0,
  operatingExpenseSpend: 0,
  totalExpenses: 0,
  purchasesIncluded: true,
  soldItems: 0,
  averageMarginPercent: null,
  inventoryCostValue: 0,
  inventoryItemsWithoutCost: 0,
  comparison: {
    label: '01.01.–16.09.2025',
    grossProfit: 0,
    revenue: 0,
    totalExpenses: 0,
    soldItems: 0,
    averageMarginPercent: null,
  },
  openCosts: [],
  salesWithoutPurchase: 0,
  points: [],
  rows: [],
  trend: { current: [trendPoint], previous: [trendPoint] },
};

const sales = signal<Sale[]>([]);
const inventoryItems = signal<InventoryItem[]>([]);
const stockLots = signal<StockLot[]>([]);
const currentWorkspace = signal<{ id: string; shop_enabled?: boolean }>({ id: 'workspace-1' });
const loadedWorkspaceId = signal<string | null>('workspace-1');
const sourceLoading = signal(false);
const sourceError = signal<Error | null>(null);
const loadPositions = vi.fn(async () => undefined);
const sourceState = { isLoading: sourceLoading, loadError: sourceError, loadedWorkspaceId };
const createReport = vi.fn(() => emptyReport);
const preferences = signal<DashboardPreferences>({ range: 'year', platform: 'all' });
const saveError = signal<string | null>(null);
const setRange = vi.fn();
const setPlatform = vi.fn();
const pendingResource = {
  hasValue: () => false,
  value: () => undefined,
  error: () => undefined,
  isLoading: () => true,
  reload: vi.fn(),
};
const focusStore = {
  context: signal(undefined),
  workspaceId: signal(undefined),
  enabled: signal([]),
  platforms: signal([]),
  conversations: pendingResource,
  messages: pendingResource,
  vintedParcels: pendingResource,
  draftCount: pendingResource,
  saleRequest: pendingResource,
  refresh: vi.fn(),
  refreshChangedAccounts: vi.fn(),
};
let restoreBindings: (() => void) | undefined;

beforeAll(async () => {
  registerLocaleData(localeDe);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  restoreBindings = await prepareMarketplaceRendering([
    { type: DashboardComponent, path: 'src/app/features/dashboard/dashboard.component.ts' },
  ]);
});
afterAll(() => {
  restoreBindings?.();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  sales.set([]);
  inventoryItems.set([]);
  stockLots.set([]);
  currentWorkspace.set({ id: 'workspace-1' });
  loadedWorkspaceId.set('workspace-1');
  sourceLoading.set(false);
  sourceError.set(null);
  loadPositions.mockClear();
  createReport.mockReset().mockReturnValue(emptyReport);
  preferences.set({ range: 'year', platform: 'all' });
  saveError.set(null);
  setRange
    .mockReset()
    .mockImplementation((range) => preferences.update((current) => ({ ...current, range })));
  setPlatform
    .mockReset()
    .mockImplementation((platform) => preferences.update((current) => ({ ...current, platform })));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [DashboardComponent],
    providers: [
      {
        provide: SalePlatformsService,
        useValue: {
          options: () =>
            mergeSalePlatforms(
              [],
              sales().map((entry) => entry.platform),
            ),
          label: (value: string) =>
            mergeSalePlatforms([], [value]).find((entry) => entry.value === value)!.label,
          error: signal(null),
          reload: vi.fn(),
        },
      },
      provideRouter([]),
      {
        provide: SalesService,
        useValue: { sales, ...sourceState, keepAllLoaded: vi.fn(), loadSales: vi.fn() },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace } },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'dashboard-test' }) } },
      {
        provide: MarketplaceSettingsService,
        useValue: { ready: signal(false), isMarketplaceEnabled: () => false },
      },
      { provide: DashboardFocusStore, useValue: focusStore },
      {
        provide: FulfillmentService,
        useValue: { orders: signal([]), loadError: signal(null), loadedWorkspaceId },
      },
      { provide: MediaService, useValue: { getProductThumbnailUrl: () => null } },
      {
        provide: SaleDraftService,
        useValue: { drafts: signal([]), loadError: signal(null), loadedWorkspaceId },
      },
      {
        provide: EbaySaleActivityStore,
        useValue: {
          drafts: signal([]),
          error: signal(null),
          loading: signal(false),
          connection: signal(null),
        },
      },
      { provide: VintedInboxUnreadCountStore, useValue: { onRefresh: vi.fn() } },
      {
        provide: InventoryService,
        useValue: {
          keepAllLoaded: vi.fn(),
          items: inventoryItems,
          ...sourceState,
          loadInventory: vi.fn(),
        },
      },
      { provide: StockService, useValue: { lots: stockLots, ...sourceState, loadPositions } },
      {
        provide: PurchaseService,
        useValue: {
          keepAllLoaded: vi.fn(),
          purchases: signal([]),
          ...sourceState,
          loadPurchases: vi.fn(),
        },
      },
      {
        provide: ExpenseService,
        useValue: { ...sourceState, ensureCurrentWorkspaceLoaded: vi.fn(), load: vi.fn() },
      },
      { provide: DashboardReportService, useValue: { createReport } },
      {
        provide: TranslateService,
        useValue: {
          get: (key: string) => of(key),
          stream: (key: string) => of(key),
          onLangChange: of({ lang: 'de', translations: {} }),
          onTranslationChange: of({ lang: 'de', translations: {} }),
          onDefaultLangChange: of({ lang: 'de', translations: {} }),
        },
      },
      {
        provide: BetaDiscordService,
        useValue: { status: async () => ({ eligible: false, linked: false, configured: false }) },
      },
      {
        provide: DashboardPreferencesService,
        useValue: { preferences, saveError, setRange, setPlatform },
      },
    ],
  });
});

afterEach(() => TestBed.resetTestingModule());

function sale(platform: string): Sale {
  return { platform, workspace_id: 'workspace-1' } as Sale;
}

function saleRow(details: Partial<DashboardSaleRow> = {}): DashboardSaleRow {
  return {
    saleId: 'sale-1',
    date: '2026-09-23',
    articles: 'Hoodie',
    quantity: 1,
    platform: 'vinted',
    revenue: 17,
    costOfGoodsSold: 5,
    sellingCosts: 0,
    resultAfterDirectCosts: 12,
    marginPercent: 70.59,
    profit: 12,
    ...details,
  };
}

function createDashboard() {
  const fixture = TestBed.createComponent(DashboardComponent);
  fixture.detectChanges();
  return fixture;
}

function metricValues(host: HTMLElement) {
  return [...host.querySelectorAll('[data-kpi] strong')].map((node) =>
    node.textContent?.replace(/\s+/g, ' ').trim(),
  );
}

function saleLinks(host: HTMLElement) {
  return [...host.querySelectorAll('app-dashboard-sales a')];
}

describe('DashboardComponent', () => {
  it('wechselt das Datum ohne erneuten Seitenaufruf', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 15, 23, 59, 59));
      const fixture = createDashboard();
      createReport.mockClear();
      vi.advanceTimersByTime(1001);
      fixture.detectChanges();
      expect(createReport).toHaveBeenCalledOnce();
      fixture.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('macht Augustverkäufe mit offenen Kosten aus der leeren Septemberansicht erreichbar', () => {
    preferences.set({ range: 'month', platform: 'all' });
    const historicalSale: Sale = {
      id: 'historical-sale',
      workspace_id: 'workspace-1',
      platform: 'ebay',
      sale_date: '2026-08-30',
      sale_price: 42.98,
      platform_fee: 7.7,
      shipping_cost: 5.19,
      packaging_cost: 0,
      other_costs: 0,
      lines: [],
      has_persisted_lines: false,
    };
    sales.set([historicalSale]);
    const service = Object.create(DashboardReportService.prototype) as DashboardReportService;
    createReport.mockImplementation((...args: unknown[]) =>
      service.createReportForRecords(
        args[0] as 'month' | 'year',
        args[1] as string,
        { purchases: [], inventoryItems: [], stockLots: [], sales: [historicalSale] },
        new Date(2026, 8, 5),
      ),
    );
    try {
      const fixture = createDashboard();
      const host = fixture.nativeElement as HTMLElement;
      expect(fixture.componentInstance.report().rows).toHaveLength(0);

      const button = host.querySelector<HTMLButtonElement>('[data-expand-sales-period] button');
      expect(button).not.toBeNull();
      button!.click();
      fixture.detectChanges();

      expect(fixture.componentInstance.report()).toMatchObject({
        revenue: 42.98,
        soldItems: 1,
        grossProfit: null,
        revenueWithoutCost: 42.98,
        salesWithoutCostCount: 1,
        salesWithoutPurchase: 1,
      });
      expect(fixture.componentInstance.report().rows).toHaveLength(1);
      expect(host.querySelector('app-dashboard-sales [title="Kosten noch offen"]')).not.toBeNull();
      for (const key of ['gross-profit', 'margin']) {
        const metric = host.querySelector(`[data-kpi="${key}"]`)!;
        expect(metric.querySelector('strong')?.textContent?.trim()).toBe('Offen');
        expect(metric.querySelector('[data-kpi-change]')).toBeNull();
      }
      expect(host.querySelector('[data-kpi="gross-profit"]')?.textContent).toContain(
        'Einkaufskosten offen',
      );
    } finally {
      createReport.mockImplementation(() => emptyReport);
    }
  });

  it('zeigt vier Kernkennzahlen und die letzten Verkäufe mit Umsatz, Datum und Plattform', () => {
    createReport.mockReturnValue({
      ...emptyReport,
      grossProfit: 20.09,
      revenue: 42.98,
      averageMarginPercent: 46.74,
      rows: [
        saleRow({
          date: '2026-08-30',
          articles: 'Nackenkissen',
          platform: 'ebay',
          revenue: 42.98,
          resultAfterDirectCosts: 20.09,
        }),
      ],
    });
    const host = createDashboard().nativeElement as HTMLElement;
    const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim();

    expect(text(host.querySelector('h1'))).toBe('Übersicht');
    expect(
      [...host.querySelectorAll('[aria-label="Kennzahlen"] [data-kpi] > span:first-child')].map(
        text,
      ),
    ).toEqual(['Umsatz', 'Verkaufsgewinn', 'Marge', 'Verkäufe']);
    expect(metricValues(host)).toEqual(['42,98 €', '20,09 €', '46,74 %', '1']);
    expect(text(host.querySelector('#sales-table-heading'))).toBe('Letzte Verkäufe');
    const [row] = saleLinks(host);
    expect(row.getAttribute('href')).toBe('/sales?saleId=sale-1');
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe('2026-08-30');
    expect(row.textContent).toContain('Nackenkissen');
    expect(row.textContent).toContain('eBay');
    expect(text(row)).toContain('42,98 €');
    expect(row.querySelector('[title^="Gewinn 20,09"]')).not.toBeNull();
  });

  it('wechselt mit der gewählten Kennzahl den Verlauf', () => {
    createReport.mockReturnValue({ ...emptyReport, revenue: 17, rows: [saleRow()] });
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const chart = () => host.querySelector('app-dashboard-trend [role="slider"]');
    expect(chart()?.getAttribute('aria-label')).toBe('Umsatz im Verlauf');
    host.querySelector<HTMLButtonElement>('[data-kpi="sales"]')!.click();
    fixture.detectChanges();
    expect(chart()?.getAttribute('aria-label')).toBe('Verkäufe im Verlauf');
    expect(host.querySelector('[data-kpi="sales"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('bietet die Schnellaktionen über Erstellen an', () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    [...host.querySelectorAll<HTMLButtonElement>('header button')]
      .find((button) => button.textContent?.trim() === 'Erstellen')!
      .click();
    fixture.detectChanges();
    const dialog = host.querySelector('app-modal-shell')!;
    expect(dialog.textContent).toContain('Schnellaktionen');
    expect(dialog.querySelector('a[href="/purchases/new"]')?.textContent).toContain(
      'Einkauf erfassen',
    );
    expect(dialog.querySelector('a[href="/sales/new"]')?.textContent).toContain('Verkauf erfassen');
    expect(dialog.textContent).toContain('Inserat erstellen');
  });

  it('färbt nur einen negativen Verkaufsgewinn als Verlust', () => {
    createReport.mockReturnValue({ ...emptyReport, revenue: 20, grossProfit: -3 });
    const host = createDashboard().nativeElement as HTMLElement;
    const critical = (key: string) =>
      host.querySelector(`[data-kpi="${key}"] strong`)?.classList.contains('text-fb-critical');
    expect(critical('gross-profit')).toBe(true);
    expect(critical('revenue')).toBe(false);
  });

  it('bietet nur Plattformen mit Verkäufen in zentraler Reihenfolge an', () => {
    sales.set([sale('vinted'), sale('ebay'), sale('vinted')]);

    const fixture = createDashboard();
    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;

    expect(component.platformSelectOptions()).toEqual([
      { value: 'all', label: 'Alle Plattformen' },
      ...SALE_PLATFORM_OPTIONS.filter(({ value }) => value === 'vinted' || value === 'ebay').map(
        ({ value, label }) => ({ value, label }),
      ),
    ]);
    expect(host.querySelector('select#dashboard-platform')).toBeNull();
    expect(host.querySelectorAll('app-custom-select')).toHaveLength(2);
  });

  it('übernimmt die Plattformauswahl aus dem Shared Select für den Bericht', () => {
    sales.set([sale('ebay'), sale('vinted')]);
    const fixture = createDashboard();
    const component = fixture.componentInstance;
    fixture.debugElement
      .queryAll(By.directive(CustomSelectComponent))[1]
      .triggerEventHandler('valueChange', 'vinted');
    fixture.detectChanges();

    expect(component.platform()).toBe('vinted');
    expect(setPlatform).toHaveBeenCalledWith('vinted');
  });

  it('behält eine gespeicherte Plattform beim Laden und zeigt ohne deren Verkäufe alle', () => {
    preferences.set({ range: 'year', platform: 'vinted' });
    loadedWorkspaceId.set(null);
    const fixture = createDashboard();
    const component = fixture.componentInstance;
    expect(component.platform()).toBe('vinted');
    expect(component.platformSelectOptions()).toContainEqual({ value: 'vinted', label: 'Vinted' });

    sales.set([sale('ebay')]);
    loadedWorkspaceId.set('workspace-1');
    fixture.detectChanges();
    expect(component.platform()).toBe('all');
    expect(createReport).toHaveBeenLastCalledWith('year', 'all');
  });

  it('normalisiert eine leere Plattformauswahl auf alle Plattformen', () => {
    const fixture = createDashboard();
    const component = fixture.componentInstance;

    component.setPlatform(null);
    fixture.detectChanges();

    expect(setPlatform).toHaveBeenCalledWith('all');
  });

  it('zeigt einen Speicherfehler einmal als Statushinweis', () => {
    saveError.set('Die Dashboard-Auswahl konnte nicht gespeichert werden.');
    const fixture = createDashboard();
    const hints = (fixture.nativeElement as HTMLElement).querySelectorAll(
      '[data-dashboard-save-error]',
    );

    expect(hints).toHaveLength(1);
    expect(hints[0]?.getAttribute('role')).toBe('status');
  });

  it('zeigt den Titel mit Icon und besteht AXE im Header', async () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('h1')?.textContent).toContain('Übersicht');
    expect(host.querySelector('app-page-header svg')).not.toBeNull();
    expect(
      (
        await axe.run(host.querySelector('header')!, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });

  it('zeigt bei Ladefehlern keine scheinbar vollständigen Nullwerte', () => {
    loadedWorkspaceId.set(null);
    sourceError.set(new Error('offline'));
    const host = createDashboard().nativeElement as HTMLElement;
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'nicht vollständig geladen',
    );
    expect(host.querySelector('app-dashboard-trend')).toBeNull();
    expect(host.textContent).toContain('Diagrammdaten nicht verfügbar.');
    expect(host.textContent).toContain('Verkäufe nicht verfügbar.');
    expect(host.textContent).not.toContain('0,00');
  });

  it('behält bestätigte leere Ergebnisse bei Aktualisierung und meldet den Fehler ohne Layoutwechsel', () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const row = host.querySelector('.recent p');
    expect(row?.textContent).toContain('Keine bestätigten Verkäufe');
    sourceLoading.set(true);
    fixture.detectChanges();
    expect(host.querySelector('.recent p')).toBe(row);
    expect(host.textContent).not.toContain('wird geladen');
    sourceLoading.set(false);
    sourceError.set(new Error('offline'));
    fixture.detectChanges();
    expect(host.querySelector('.recent p')).toBe(row);
    expect(host.querySelector('[role=alert]')?.closest('.fixed')).not.toBeNull();
  });

  it('zeigt Verkauf und Umsatz vor dem Einkauf, aber noch keinen Gewinn oder Vergleich', () => {
    const purchaseWorkspace = signal<string | null>(null);
    TestBed.overrideProvider(PurchaseService, {
      useValue: {
        keepAllLoaded: vi.fn(),
        purchases: signal([]),
        ...sourceState,
        loadedWorkspaceId: purchaseWorkspace,
      },
    });
    createReport.mockReturnValue({
      ...emptyReport,
      revenue: 17,
      grossProfit: 12,
      rows: [saleRow()],
    });
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const [row] = saleLinks(host);
    expect(row.textContent).toContain('Hoodie');
    expect(row.querySelector('[title^="Gewinn"]')).toBeNull();
    expect(metricValues(host).slice(0, 2)).toEqual(['17,00 €', '–']);
    purchaseWorkspace.set('workspace-1');
    fixture.detectChanges();
    expect(saleLinks(host)[0]).toBe(row);
    expect(row.querySelector('[title^="Gewinn 12,00"]')).not.toBeNull();
    expect(metricValues(host).slice(0, 2)).toEqual(['17,00 €', '12,00 €']);
  });

  it('versteckt alte Workspace-Werte sofort und lädt die Bestandslose für den neuen Workspace', async () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('app-dashboard-trend')).not.toBeNull();
    currentWorkspace.set({ id: 'workspace-2' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(loadPositions).toHaveBeenCalledWith('workspace-2');
    expect(host.querySelector('app-dashboard-trend')).toBeNull();
    expect(host.textContent).toContain('Übersicht wird geladen …');
    expect(host.textContent).toContain('Verkäufe werden geladen …');
  });

  it('zeigt einen geladenen leeren Workspace als leer, nicht als Fehler', () => {
    const host = createDashboard().nativeElement as HTMLElement;
    expect(metricValues(host)[0]).toBe('0,00 €');
    expect(host.textContent).toContain('Keine bestätigten Verkäufe');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('blättert durch die letzten Verkäufe und merkt sich die Seite bis zum Filterwechsel', () => {
    createReport.mockReturnValue({
      ...emptyReport,
      rows: Array.from({ length: 11 }, (_, index) =>
        saleRow({ saleId: `paged-sale-${index}`, articles: `Artikel ${index}` }),
      ),
    });
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(saleLinks(host)).toHaveLength(4);
    const pager = host.querySelector('[data-table-pager]') as HTMLElement;
    expect(pager.textContent).toContain('1–4 von 11');

    pager.querySelector<HTMLElement>('[aria-label="Nächste Seite"]')!.click();
    fixture.detectChanges();
    expect(pager.textContent).toContain('5–8 von 11');
    expect(saleLinks(host)[0].textContent).toContain('Artikel 4');

    fixture.destroy();
    const returned = createDashboard();
    expect(returned.componentInstance.recentSalesPage()).toBe(2);
    expect(saleLinks(returned.nativeElement)[0].textContent).toContain('Artikel 4');
    returned.componentInstance.setRange('month');
    returned.detectChanges();
    expect(returned.componentInstance.recentSalesPage()).toBe(1);
  });

  it('öffnet Vinted- und eBay-Erstellung und erhält den Kleinanzeigen-Platzhalter', () => {
    const fixture = createDashboard();
    fixture.componentInstance.listingDialogOpen.set(true);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('a[href="/marketplaces/vinted/listings/new"]')).not.toBeNull();
    expect(host.querySelector('a[href="/marketplaces/ebay/listings/new"]')).not.toBeNull();
    expect(host.querySelectorAll('app-modal-shell app-badge')).toHaveLength(1);
    expect(
      host.querySelector('app-modal-shell app-marketplace-platform-identity .sr-only'),
    ).toBeNull();
    expect(host.querySelector('a[href="/listings/new"]')).toBeNull();
  });
});
