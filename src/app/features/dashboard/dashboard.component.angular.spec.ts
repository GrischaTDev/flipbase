import { SummaryMetricComponent } from '../../shared/components/summary-metric/summary-metric.component';
import '@angular/compiler';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { EventEmitter, signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import axe from 'axe-core';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { of, Subject } from 'rxjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardReport, InventoryItem, Sale, StockLot } from '../../core/models/flipbase.models';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SALE_PLATFORM_OPTIONS } from '../../core/config/sale-platform-options';
import { mergeSalePlatforms } from '../../core/models/sale-platforms';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { MarketplacePlatformIdentityComponent } from '../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { DashboardReportService } from './services/dashboard-report.service';
import { AuthService } from '../../core/services/auth.service';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { MarketplaceOverviewService } from '../marketplaces/services/marketplace-overview.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { InventoryService } from '../../core/services/inventory.service';
import { StockService } from '../../core/services/stock.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { ExpenseService } from '../../core/services/expense.service';
import { SalesService } from '../../core/services/sales.service';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { RevenueChartComponent } from '../../shared/components/revenue-chart/revenue-chart.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { BetaDiscordService } from '../beta-discord/services/beta-discord.service';
import { DashboardComponent } from './dashboard.component';
import { DashboardFocusStore } from './services/dashboard-focus.store';
import { DashboardViewState } from './services/dashboard-view-state';
import { VintedShippingService } from '../fulfillment/vinted-shipping.service';
import { SaleDraftService } from '../sales/services/sale-draft.service';
import { EbayAccountApiService } from '../marketplaces/services/ebay-account-api.service';
import { MarketplaceApiService } from '../marketplaces/services/marketplace-api.service';
import { VintedListingDraftService } from '../marketplaces/services/vinted-listing-draft.service';
import { VintedWorkspaceCacheService } from '../marketplaces/services/vinted-workspace-cache.service';
import { DashboardPreferences } from './models/dashboard-preferences';
import { DashboardPreferencesService } from './services/dashboard-preferences.service';
import { TablePagerComponent } from '../../shared/components/table-pager/table-pager.component';

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
  outputs: Record<string, string>;
}

const componentResources: Readonly<Record<string, string>> = {
  './summary-metric.component.html':
    'src/app/shared/components/summary-metric/summary-metric.component.html',
  './modal-shell.component.scss':
    'src/app/shared/components/modal-shell/modal-shell.component.scss',
  './modal-shell.component.html':
    'src/app/shared/components/modal-shell/modal-shell.component.html',
  './marketplace-platform-identity.component.html':
    'src/app/shared/components/marketplace-platform-identity/marketplace-platform-identity.component.html',
  './page-header.component.scss':
    'src/app/shared/components/page-header/page-header.component.scss',
  './page-header.component.html':
    'src/app/shared/components/page-header/page-header.component.html',
  './badge.component.html': 'src/app/shared/components/badge/badge.component.html',
  './badge.component.scss': 'src/app/shared/components/badge/badge.component.scss',
  './button.component.html': 'src/app/shared/components/button/button.component.html',
  './button.component.scss': 'src/app/shared/components/button/button.component.scss',
  './card.component.html': 'src/app/shared/components/card/card.component.html',
  './card.component.scss': 'src/app/shared/components/card/card.component.scss',
  './custom-select.component.html':
    'src/app/shared/components/custom-select/custom-select.component.html',
  './custom-select.component.scss':
    'src/app/shared/components/custom-select/custom-select.component.scss',

  './dashboard-marketplaces.component.html':
    'src/app/features/dashboard/components/dashboard-marketplaces/dashboard-marketplaces.component.html',
  './segmented-tabs.component.html':
    'src/app/shared/components/segmented-tabs/segmented-tabs.component.html',
  './dashboard-sales.component.html':
    'src/app/features/dashboard/components/dashboard-sales/dashboard-sales.component.html',
  './product-thumbnail.component.html':
    'src/app/shared/components/product-thumbnail/product-thumbnail.component.html',
  './dashboard-trend.component.html':
    'src/app/features/dashboard/components/dashboard-trend/dashboard-trend.component.html',
  './dashboard-focus.component.html':
    'src/app/features/dashboard/components/dashboard-focus/dashboard-focus.component.html',
  './dashboard.component.html': 'src/app/features/dashboard/dashboard.component.html',
  './table-pager.component.html':
    'src/app/shared/components/table-pager/table-pager.component.html',
  './beta-discord-banner.component.html':
    'src/app/features/beta-discord/components/beta-discord-banner/beta-discord-banner.component.html',
  './revenue-chart.component.html':
    'src/app/shared/components/revenue-chart/revenue-chart.component.html',
};

const emptyReport: DashboardReport = {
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
let customSelectInputMetadataSnapshot: AngularInputMetadata | null = null;
let revenueChartInputMetadataSnapshot: AngularInputMetadata | null = null;
let customSelectValueChangeDescriptor: PropertyDescriptor | undefined;
let revenueChartInitializeDescriptor: PropertyDescriptor | undefined;

beforeAll(async () => {
  registerLocaleData(localeDe);
  await ɵresolveComponentResources((url) => {
    const resource = componentResources[url];
    if (!resource) throw new Error(`Unbekannte Test-Ressource: ${url}`);
    return readFile(resolve(resource), 'utf8');
  });
  for (const [component, names] of [
    [
      ButtonComponent,
      [
        'variant',
        'shape',
        'size',
        'link',
        'icon',
        'iconPosition',
        'ariaPressed',
        'fullWidth',
        'contentAlign',
        'queryParams',
        'title',
        'iconOnly',
        'ariaLabel',
        'disabled',
      ],
    ],
    [TablePagerComponent, ['totalItems', 'pageSize', 'ariaLabel', 'page']],
    [SummaryMetricComponent, ['label', 'value', 'icon', 'negative']],
    [CardComponent, ['padding', 'rounded', 'variant', 'contentLayout']],
    [PageHeaderComponent, ['title', 'subtitle', 'icon', 'appearance']],
    [MarketplacePlatformIdentityComponent, ['platform', 'displayName', 'iconOnly']],
    [ModalShellComponent, ['title', 'subtitle', 'size', 'hasFooter']],
  ] as const) {
    const metadata = (component as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
    metadata.inputs = { ...metadata.inputs };
    metadata.outputs = { ...metadata.outputs };
    for (const name of names) metadata.inputs[name] = [name, 1, null];
    if (component === ButtonComponent) metadata.outputs['clicked'] = 'clicked';
    if (component === TablePagerComponent) metadata.outputs['pageChange'] = 'page';
  }
});

beforeEach(() => {
  const metadata = (CustomSelectComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
  customSelectInputMetadataSnapshot = {
    inputs: metadata.inputs,
    declaredInputs: metadata.declaredInputs,
    outputs: metadata.outputs,
  };
  metadata.inputs = {
    ...metadata.inputs,
    options: ['options', 1, null],
    value: ['value', 1, null],
    placeholder: ['placeholder', 1, null],
    variant: ['variant', 1, null],
    size: ['size', 1, null],
    disabled: ['disabled', 1, null],
    widthClass: ['widthClass', 1, null],
    openDirection: ['openDirection', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    triggerId: ['triggerId', 1, null],
  };
  metadata.declaredInputs = {
    ...metadata.declaredInputs,
    options: 'options',
    value: 'value',
    placeholder: 'placeholder',
    variant: 'variant',
    size: 'size',
    disabled: 'disabled',
    widthClass: 'widthClass',
    openDirection: 'openDirection',
    ariaLabel: 'ariaLabel',
    triggerId: 'triggerId',
  };
  metadata.outputs = {
    ...metadata.outputs,
    valueChange: 'valueChange',
  };
  customSelectValueChangeDescriptor = Object.getOwnPropertyDescriptor(
    CustomSelectComponent.prototype,
    'valueChange',
  );
  Object.defineProperty(CustomSelectComponent.prototype, 'valueChange', {
    configurable: true,
    value: new EventEmitter<string | null>(),
  });
  const revenueChartMetadata = (RevenueChartComponent as unknown as { ɵcmp: AngularInputMetadata })
    .ɵcmp;
  revenueChartInputMetadataSnapshot = {
    inputs: revenueChartMetadata.inputs,
    declaredInputs: revenueChartMetadata.declaredInputs,
    outputs: revenueChartMetadata.outputs,
  };
  revenueChartMetadata.inputs = {
    ...revenueChartMetadata.inputs,
    points: ['points', 1, null],
  };
  revenueChartMetadata.declaredInputs = {
    ...revenueChartMetadata.declaredInputs,
    points: 'points',
  };
  const revenueChartPrototype = RevenueChartComponent.prototype as unknown as Record<
    string,
    unknown
  >;
  revenueChartInitializeDescriptor = Object.getOwnPropertyDescriptor(
    revenueChartPrototype,
    'initializeChart',
  );
  Object.defineProperty(revenueChartPrototype, 'initializeChart', {
    configurable: true,
    value: () => undefined,
  });

  sales.set([]);
  localStorage.removeItem('flipbase_widescreen');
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
      { provide: MarketplaceSettingsService, useValue: { ready: signal(false) } },
      { provide: MarketplaceOverviewService, useValue: { loadAccounts: vi.fn() } },
      {
        provide: InventoryService,
        useValue: { items: inventoryItems, ...sourceState, loadInventory: vi.fn() },
      },
      { provide: StockService, useValue: { lots: stockLots, ...sourceState, loadPositions } },
      { provide: PurchaseService, useValue: { ...sourceState, loadPurchases: vi.fn() } },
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

afterEach(() => {
  localStorage.removeItem('flipbase_widescreen');
  try {
    TestBed.resetTestingModule();
  } finally {
    if (customSelectInputMetadataSnapshot) {
      const metadata = (CustomSelectComponent as unknown as { ɵcmp: AngularInputMetadata }).ɵcmp;
      metadata.inputs = customSelectInputMetadataSnapshot.inputs;
      metadata.declaredInputs = customSelectInputMetadataSnapshot.declaredInputs;
      metadata.outputs = customSelectInputMetadataSnapshot.outputs;
      customSelectInputMetadataSnapshot = null;
    }

    if (customSelectValueChangeDescriptor) {
      Object.defineProperty(
        CustomSelectComponent.prototype,
        'valueChange',
        customSelectValueChangeDescriptor,
      );
    } else {
      delete (CustomSelectComponent.prototype as { valueChange?: unknown }).valueChange;
    }
    customSelectValueChangeDescriptor = undefined;

    if (revenueChartInputMetadataSnapshot) {
      const revenueChartMetadata = (
        RevenueChartComponent as unknown as { ɵcmp: AngularInputMetadata }
      ).ɵcmp;
      revenueChartMetadata.inputs = revenueChartInputMetadataSnapshot.inputs;
      revenueChartMetadata.declaredInputs = revenueChartInputMetadataSnapshot.declaredInputs;
      revenueChartMetadata.outputs = revenueChartInputMetadataSnapshot.outputs;
      revenueChartInputMetadataSnapshot = null;
    }

    const revenueChartPrototype = RevenueChartComponent.prototype as unknown as Record<
      string,
      unknown
    >;
    if (revenueChartInitializeDescriptor) {
      Object.defineProperty(
        revenueChartPrototype,
        'initializeChart',
        revenueChartInitializeDescriptor,
      );
    } else {
      delete revenueChartPrototype['initializeChart'];
    }
    revenueChartInitializeDescriptor = undefined;
  }
});

function sale(platform: string): Sale {
  return { platform, workspace_id: 'workspace-1' } as Sale;
}

function createDashboard() {
  const fixture = TestBed.createComponent(DashboardComponent);
  fixture.detectChanges();
  return fixture;
}

describe('DashboardComponent', () => {
  it('bewahrt bestätigte Fokuswerte bis zur Aktualisierung und verwirft verspätete Antworten bei Rechtewechsel', async () => {
    const access = signal<{ workspaceId: string; scope: { userId: string }; role: string } | null>({
      workspaceId: 'workspace-1',
      scope: { userId: 'dashboard-test' },
      role: 'owner',
    });
    const account = { workspaceId: 'workspace-1', connectionId: 'seller', status: 'connected' };
    const accounts = vi.fn(async () => [account]);
    const readVintedList = vi
      .fn()
      .mockResolvedValue({ filterCounts: { unread: 2, negotiating: 1 } });
    const shipments = vi.fn().mockResolvedValue({ items: [] });
    const revision = signal(0);
    const connections = vi
      .fn()
      .mockReturnValue({ canManage: true, connections: [{ ...account, marketplace: 'vinted' }] });
    TestBed.overrideProvider(WorkspaceService, {
      useValue: { currentWorkspace, readContext: access },
    });
    TestBed.overrideProvider(MarketplaceSettingsService, {
      useValue: {
        ready: signal(true),
        isMarketplaceEnabled: (platform: string) => platform === 'vinted',
      },
    });
    TestBed.overrideProvider(MarketplaceOverviewService, { useValue: { loadAccounts: accounts } });
    TestBed.overrideProvider(MarketplaceApiService, { useValue: { readVintedList } });
    TestBed.overrideProvider(VintedWorkspaceCacheService, {
      useValue: { connectionRevision: revision, getConnections: connections },
    });
    TestBed.overrideProvider(VintedShippingService, { useValue: { list: shipments } });
    const events = new Subject<NavigationEnd>();
    TestBed.overrideProvider(Router, { useValue: { events } });
    TestBed.overrideProvider(SaleDraftService, {
      useValue: { load: vi.fn(), loadError: signal(null) },
    });
    TestBed.overrideProvider(EbayAccountApiService, { useValue: { connectionKey: signal(null) } });
    TestBed.overrideProvider(VintedListingDraftService, {
      useValue: { list: async () => ({ items: [], nextCursor: null }) },
    });
    const store = TestBed.inject(DashboardFocusStore);
    const view = TestBed.inject(DashboardViewState);
    view.metric.set('sales');
    const today = new Date();
    store.refresh(today);
    await vi.waitFor(() => {
      TestBed.tick();
      expect(store.conversations.value()?.unread).toBe(2);
      expect(store.vintedParcels.value()).toEqual([]);
    });
    expect(accounts).toHaveBeenCalledWith('workspace-1', 'vinted', false);
    let finish!: (response: { filterCounts: { unread: number } }) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    readVintedList.mockReturnValueOnce(pending);
    revision.set(1);
    events.next(new NavigationEnd(1, '/catalog', '/catalog'));
    store.refresh(today);
    TestBed.tick();
    expect(accounts).toHaveBeenCalledOnce();
    expect(shipments).toHaveBeenCalledOnce();
    expect(readVintedList).toHaveBeenCalledOnce();
    events.next(
      new NavigationEnd(2, '/marketplaces/vinted/messages', '/marketplaces/vinted/messages'),
    );
    store.refresh(today);
    TestBed.tick();
    events.next(
      new NavigationEnd(3, '/marketplaces/vinted/messages', '/marketplaces/vinted/messages'),
    );
    store.refresh(today);
    TestBed.tick();
    expect(readVintedList).toHaveBeenCalledTimes(2);
    expect(store.conversations.value()?.unread).toBe(2);
    expect(store.vintedParcels.value()).toEqual([]);
    expect(store.draftCount.value()?.count).toBe(0);
    expect(view.metric()).toBe('sales');
    connections.mockReturnValue(null);
    revision.set(2);
    expect(store.conversations.hasValue()).toBe(false);
    access.set({ ...access()!, role: 'member' });
    expect(view.metric()).toBe('revenue');
    expect(store.workspaceId()).toBeUndefined();
    finish({ filterCounts: { unread: 99 } });
    await pending;
    TestBed.tick();
    expect(store.vintedParcels.hasValue()).toBe(false);
    expect(store.conversations.hasValue()).toBe(false);
    expect(store.platforms().flatMap((g) => g.accounts)).toEqual([]);
  });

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
  it('zeigt Abschnittsüberschriften und Tabellenköpfe ohne dekorative Versalschrift', () => {
    const fixture = createDashboard();
    const headings = [...(fixture.nativeElement as HTMLElement).querySelectorAll('h2, thead')];
    expect(headings.length).toBeGreaterThanOrEqual(2);
    for (const heading of headings) {
      expect(heading.className).not.toMatch(/uppercase|tracking-/);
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
      expect(host.textContent).toContain('Kosten noch offen');
      expect(host.textContent).not.toContain('Zu erledigen');
      expect(host.textContent).toContain('Einkaufskosten offen');
      for (const key of ['gross-profit', 'margin']) {
        const metric = host.querySelector(`[data-kpi="${key}"]`)!;
        expect(metric.querySelector('.metric-value')?.textContent?.trim()).toBe('Offen');
        expect(metric.querySelector('[data-kpi-change]')).toBeNull();
      }
    } finally {
      createReport.mockImplementation(() => emptyReport);
    }
  });

  it('fokussiert das Dashboard auf vier Kernkennzahlen und eine kompakte Verkaufsliste', () => {
    createReport.mockReturnValueOnce({
      ...emptyReport,
      grossProfit: 20.09,
      revenue: 42.98,
      averageMarginPercent: 46.74,
      inventoryCostValue: 116.67,
      inventoryItemsWithoutCost: 5,
      soldItems: 6,
      rows: [
        {
          saleId: 'sale-1',
          date: '2026-08-30',
          articles: 'Nackenkissen',
          quantity: 2,
          platform: 'ebay',
          revenue: 42.98,
          costOfGoodsSold: 10,
          sellingCosts: 12.89,
          resultAfterDirectCosts: 20.09,
          marginPercent: 46.74,
          profit: 20.09,
        },
      ],
    });

    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const kpiSection = host.querySelector('[aria-label="Kennzahlen"]') as HTMLElement;
    const journal = host.querySelector('#sales-table-heading')?.closest('section');
    const headers = [...(journal?.querySelectorAll('thead th') ?? [])].map((header) =>
      header.textContent?.replace(/\s+/g, ' ').trim(),
    );

    expect(host.querySelector('h1')?.textContent?.trim()).toBe('Übersicht');
    expect(
      [...kpiSection.querySelectorAll('[data-kpi]')].map((card) =>
        card.querySelector('h2')?.textContent?.trim(),
      ),
    ).toEqual(['Umsatz', 'Gewinn', 'Marge', 'Verkäufe']);

    const kpi = (name: string) =>
      host.querySelector(`[data-kpi="${name}"]`)?.textContent?.replace(/\s+/g, ' ').trim();
    expect(kpi('revenue')).toContain('42,98 €');
    expect(kpi('gross-profit')).toContain('20,09 €');
    expect(kpi('margin')).toContain('46,74 %');
    expect(host.querySelector('[data-kpi="inventory-capital"]')).toBeNull();
    expect(host.querySelector('[data-kpi="purchases"]')).toBeNull();
    expect(host.querySelector('[data-kpi="operating-expenses"]')).toBeNull();
    expect(host.querySelector('[data-kpi="total-expenses"]')).toBeNull();
    expect(kpiSection.querySelector('[data-kpi-hint]')).toBeNull();

    expect(host.querySelector('#inventory-overview-heading')?.textContent?.trim()).toBe(
      'Bestand im Blick',
    );
    expect(host.textContent).toContain('5 Stück ohne Kostenangabe');

    expect(journal?.querySelector('h2')?.textContent?.trim()).toBe('Letzte Verkäufe');
    expect(journal?.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe(
      'Letzte Verkäufe – Tabelle',
    );
    expect(kpi('sales')).not.toContain('Stück verkauft');
    expect(headers).toEqual(['Datum', 'Artikel', 'Plattform', 'Gewinn']);
    expect(journal?.querySelector('tbody tr td:first-child')?.textContent?.trim()).toBe(
      '30.08.2026',
    );
    expect(journal?.querySelector('tbody tr td:nth-child(2)')?.textContent).not.toContain(
      '30.08.2026',
    );
    expect(journal?.querySelector('tbody tr td:nth-child(4)')?.className).toContain('positive');
  });

  it('zeigt die wichtigsten Schnellaktionen im Dashboard', () => {
    const fixture = createDashboard();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(text).toContain('Schnellaktionen');
    expect(text).toContain('Einkauf erfassen');
    expect(text).toContain('Verkauf erfassen');
    expect(text).toContain('Inserat erstellen');
    expect(text).not.toContain('Bilder optimieren');
    expect(text).not.toContain('Zu erledigen');
  });

  it('markiert einen negativen Verkaufsgewinn eindeutig, ohne den Artikel als Fehler zu färben', () => {
    createReport.mockReturnValueOnce({
      ...emptyReport,
      rows: [
        {
          saleId: 'sale-loss',
          date: '2026-09-18',
          articles: 'Verlustverkauf',
          quantity: 1,
          platform: 'ebay',
          revenue: 20,
          costOfGoodsSold: 18,
          sellingCosts: 5,
          resultAfterDirectCosts: -3,
          marginPercent: -15,
          profit: -3,
        },
      ],
    });

    const fixture = createDashboard();
    const journal = (fixture.nativeElement as HTMLElement)
      .querySelector('#sales-table-heading')
      ?.closest('section');
    const cells = journal?.querySelectorAll('tbody tr td');

    expect(cells?.[1]?.className).not.toContain('negative');
    expect(cells?.[3]?.className).toContain('negative');
  });

  it('isoliert den Chart-Lifecycle im Dashboard-Header-Test ohne Angular-Laufzeitfehler', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const fixture = createDashboard();
      await fixture.whenStable();

      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('übernimmt die zentrale Plattformreihenfolge für den Shared Select', () => {
    sales.set([sale('vinted'), sale('ebay'), sale('vinted')]);

    const fixture = createDashboard();
    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;

    expect(component.platformSelectOptions()).toEqual([
      { value: 'all', label: 'Alle Plattformen' },
      ...SALE_PLATFORM_OPTIONS.map(({ value, label }) => ({ value, label })),
    ]);
    expect(host.querySelector('select#dashboard-platform')).toBeNull();
    expect(host.querySelectorAll('app-custom-select')).toHaveLength(2);
  });

  it('übernimmt die Plattformauswahl aus dem Shared Select für den Bericht', () => {
    sales.set([sale('ebay'), sale('vinted')]);
    const fixture = createDashboard();
    const component = fixture.componentInstance;
    const select = fixture.debugElement.queryAll(By.directive(CustomSelectComponent))[1]
      .componentInstance as CustomSelectComponent<string> & {
      valueChange: EventEmitter<string | null>;
    };

    select.valueChange.emit('vinted');
    fixture.detectChanges();

    expect(component.platform()).toBe('vinted');
    expect(setPlatform).toHaveBeenCalledWith('vinted');
  });

  it('behält eine gespeicherte Plattform auch ohne aktuelle Verkäufe als Option', async () => {
    preferences.set({ range: 'year', platform: 'vinted' });
    sales.set([sale('ebay'), sale('vinted')]);
    const fixture = createDashboard();
    const component = fixture.componentInstance;

    sales.set([sale('ebay')]);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.platform()).toBe('vinted');
    expect(component.platformSelectOptions()).toContainEqual({ value: 'vinted', label: 'Vinted' });
    expect(createReport).toHaveBeenLastCalledWith('year', 'vinted');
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

  it('zeigt bei Ladefehlern keine scheinbar vollständigen Bestands- oder Nullwerte', () => {
    loadedWorkspaceId.set(null);
    sourceError.set(new Error('offline'));
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'nicht vollständig geladen',
    );
    expect(
      [...host.querySelectorAll('.metric-value')].map((node) => node.textContent?.trim()),
    ).toEqual(['–', '–', '–', '–']);
    expect(host.textContent).not.toContain('Keine offenen Kostenangaben.');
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
      useValue: { ...sourceState, loadedWorkspaceId: purchaseWorkspace },
    });
    createReport.mockReturnValue({
      ...emptyReport,
      revenue: 17,
      grossProfit: 12,
      rows: [
        {
          saleId: 'purchase-pending',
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
        },
      ],
    });
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const row = host.querySelector('.sales-table tbody tr');
    expect(row?.textContent).toContain('Hoodie');
    expect(row?.textContent).not.toContain('12,00');
    expect(host.querySelector('[data-kpi=revenue]')?.textContent).toContain('17,00');
    expect(host.querySelector('[data-kpi=gross-profit]')?.textContent).not.toContain('12,00');
    purchaseWorkspace.set('workspace-1');
    fixture.detectChanges();
    expect(host.querySelector('.sales-table tbody tr')).toBe(row);
    expect(row?.textContent).toContain('12,00');
  });

  it('versteckt alte Workspace-Werte sofort und lädt die Bestandslose für den neuen Workspace', async () => {
    const fixture = createDashboard();
    currentWorkspace.set({ id: 'workspace-2' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(loadPositions).toHaveBeenCalledWith('workspace-2');
    expect(fixture.componentInstance.ready()).toBe(false);
    expect(
      fixture.nativeElement
        .querySelector('[data-kpi="revenue"] .metric-value')
        ?.textContent?.trim(),
    ).toBe('–');
  });

  it('zeigt weder Insights noch erfundene Bestandsvergleiche', () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).not.toContain('Insights');
    expect(host.querySelector('[data-kpi="inventory-capital"] svg.sparkline')).toBeNull();
    expect(host.querySelector('[data-kpi="inventory-capital"] [data-kpi-change]')).toBeNull();
  });

  it('zeigt einen geladenen leeren Workspace als leer, nicht als Fehler', () => {
    const fixture = createDashboard();
    expect(fixture.componentInstance.ready()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('[data-kpi="revenue"] .metric-value')?.textContent,
    ).toMatch(/0,00/);
    expect(fixture.nativeElement.textContent).toContain('Keine bestätigten Verkäufe');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('zeigt in den letzten Verkäufen nur Plattformlogos mit zugänglichen Namen', () => {
    createReport.mockReturnValue({
      ...emptyReport,
      rows: ['vinted', 'kleinanzeigen', 'ebay', 'Flohmarkt'].map((platform, index) => ({
        saleId: `platform-sale-${index}`,
        date: '2026-09-23',
        articles: `Artikel ${index}`,
        quantity: 1,
        platform,
        revenue: 20,
        costOfGoodsSold: 10,
        sellingCosts: 0,
        resultAfterDirectCosts: 10,
        marginPercent: 50,
        profit: 10,
      })),
    });
    const host = createDashboard().nativeElement as HTMLElement;
    const cells = [...host.querySelectorAll('.sales-table tbody td:nth-child(3)')];
    for (const [index, platform] of ['vinted', 'kleinanzeigen', 'ebay'].entries()) {
      expect(cells[index].querySelector('img')?.getAttribute('src')).toBe(
        `/images/platforms/${platform}.svg`,
      );
      expect(cells[index].querySelector('img')?.getAttribute('alt')).toBe('');
      expect(cells[index].querySelector('app-badge')).toBeNull();
      expect(cells[index].querySelector('.sr-only')?.textContent?.trim()).toBe(
        ['Vinted', 'Kleinanzeigen', 'eBay'][index],
      );
      expect(cells[index].querySelector('[title]')?.getAttribute('title')).toBe(
        ['Vinted', 'Kleinanzeigen', 'eBay'][index],
      );
    }
    expect(cells[0].textContent).toContain('Vinted');
    expect(cells[1].textContent).toContain('Kleinanzeigen');
    expect(cells[2].textContent).toContain('eBay');
    expect(cells).toHaveLength(3);
  });

  it('zeigt ohne Shop auch bei gespeichertem Widescreen zehn Verkäufe je Seite mit Pager', () => {
    localStorage.setItem('flipbase_widescreen', 'true');
    const workspaceWithoutShop = { id: 'workspace-1', shop_enabled: false };
    currentWorkspace.set(workspaceWithoutShop);
    createReport.mockReturnValue({
      ...emptyReport,
      rows: Array.from({ length: 23 }, (_, index) => ({
        saleId: `paged-sale-${index}`,
        date: '2026-09-23',
        articles: `Artikel ${index}`,
        quantity: 1,
        platform: 'vinted',
        revenue: 20,
        costOfGoodsSold: 10,
        sellingCosts: 0,
        resultAfterDirectCosts: 10,
        marginPercent: 50,
        profit: 10,
      })),
    });
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-dashboard-widescreen]')).toBeNull();
    expect(host.querySelector('.bottom-grid')?.className).not.toContain('xl:grid-cols');
    expect(host.querySelector('#inventory-overview-heading')).toBeNull();
    expect(host.querySelectorAll('.sales-table tbody tr')).toHaveLength(10);
    const pager = host.querySelector('[data-table-pager]') as HTMLElement;
    expect(pager.textContent).toContain('1–10 von 23');

    (pager.querySelector('[aria-label="Nächste Seite"]') as HTMLElement).click();
    fixture.detectChanges();
    expect(pager.textContent).toContain('11–20 von 23');
    expect(fixture.componentInstance.recentSalesPage()).toBe(2);
    expect(host.querySelector('.sales-table tbody tr')?.textContent).toContain('Artikel 10');

    fixture.destroy();
    const returned = createDashboard();
    expect(returned.componentInstance.recentSalesPage()).toBe(2);
    expect(returned.nativeElement.querySelector('.sales-table tbody tr')?.textContent).toContain(
      'Artikel 10',
    );
    returned.componentInstance.setRange('month');
    returned.detectChanges();
    expect(returned.componentInstance.recentSalesPage()).toBe(1);
  });

  it('zeigt Kennzahlenicons ohne Mini-Kurven und vier Lagergruppen', () => {
    const host = createDashboard().nativeElement as HTMLElement;
    expect(host.querySelectorAll('[data-kpi] svg')).toHaveLength(4);
    expect(host.querySelectorAll('.sparkline')).toHaveLength(0);
    expect(
      [...host.querySelectorAll('.stock-list dt')].map((entry) => entry.textContent?.trim()),
    ).toEqual(['Bis 30 Tage', '31–60 Tage', '61–90 Tage', 'Über 90 Tage']);
    expect(host.textContent).not.toContain('Durchschnittl. EK');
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
