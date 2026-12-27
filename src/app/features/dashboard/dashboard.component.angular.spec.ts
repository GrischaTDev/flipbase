import '@angular/compiler';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import axe from 'axe-core';
import { of } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import type { DashboardSaleRow, Sale } from '../../core/models/flipbase.models';
import { SALE_PLATFORM_OPTIONS } from '../../core/config/sale-platform-options';
import { mergeSalePlatforms } from '../../core/models/sale-platforms';
import { AuthService } from '../../core/services/auth.service';
import { ExpenseRecurringService } from '../../core/services/expense-recurring.service';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { MediaService } from '../../core/services/media.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { BetaDiscordService } from '../beta-discord/services/beta-discord.service';
import { VintedInboxUnreadCountStore } from '../marketplaces/vinted/messages/services/vinted-inbox-unread-count.store';
import { EbaySaleActivityStore } from '../sales/services/ebay-sale-activity.store';
import { SaleDraftService } from '../sales/services/sale-draft.service';
import { DashboardComponent } from './dashboard.component';
import { DashboardPreferences } from './models/dashboard-preferences';
import type {
  DashboardOverviewData,
  DashboardOverviewRequest,
} from './models/dashboard-overview-data';
import { DashboardFocusStore } from './services/dashboard-focus.store';
import { DashboardOverviewStore } from './services/dashboard-overview.store';
import { DashboardPreferencesService } from './services/dashboard-preferences.service';
import { dashboardOverviewFromRecords } from './testing/dashboard-overview-from-records';

const emptyData = dashboardOverviewFromRecords(
  { range: 'year', platform: 'all', today: new Date() },
  {},
);

const currentWorkspace = signal<{ id: string; shop_enabled?: boolean }>({ id: 'workspace-1' });
const loaded = signal<{
  key: string;
  request: DashboardOverviewRequest;
  data: DashboardOverviewData;
} | null>(null);
const soldPlatforms = signal<readonly string[] | null>([]);
const storedAt = signal<number | null>(null);
const accessConfirmed = signal(true);
const overview = {
  loaded,
  data: computed(() => loaded()?.data ?? null),
  fetchedData: computed(() => loaded()?.data ?? null),
  storedAt,
  startRequest: signal<DashboardOverviewRequest | null>(null),
  accessConfirmed,
  soldPlatforms,
  error: signal<Error | null>(null),
  loading: signal(false),
  load: vi.fn(),
  ensureRows: vi.fn(),
};
const bookDueOnce = vi.fn();

function answer(
  data: Partial<DashboardOverviewData>,
  request: Partial<DashboardOverviewRequest> = {},
): void {
  loaded.set({
    key: '',
    request: { range: 'year', platform: 'all', today: new Date(), ...request },
    data: { ...emptyData, ...data },
  });
}

function answerRows(
  rows: readonly Partial<DashboardSaleRow>[],
  totals: Partial<DashboardOverviewData['current']> = {},
): void {
  answer({
    hasSales: rows.length > 0,
    current: { ...emptyData.current, sales: rows.length, ...totals },
    rows: rows.map((row, index) => ({
      saleId: `sale-${index}`,
      date: '2026-09-23',
      articles: `Artikel ${index}`,
      platform: 'vinted',
      revenue: 20,
      resultAfterDirectCosts: 10,
      imagePath: null,
      shippingStatus: null,
      ...row,
    })),
  });
}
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
  currentWorkspace.set({ id: 'workspace-1' });
  accessConfirmed.set(true);
  answer({});
  soldPlatforms.set([]);
  overview.error.set(null);
  overview.loading.set(false);
  overview.load.mockClear();
  overview.ensureRows.mockClear();
  bookDueOnce.mockClear();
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
          options: () => mergeSalePlatforms([], soldPlatforms() ?? []),
          label: (value: string) =>
            mergeSalePlatforms([], [value]).find((entry) => entry.value === value)!.label,
          error: signal(null),
          reload: vi.fn(),
        },
      },
      provideRouter([]),
      { provide: WorkspaceService, useValue: { currentWorkspace } },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'dashboard-test' }) } },
      {
        provide: MarketplaceSettingsService,
        useValue: { ready: signal(false), isMarketplaceEnabled: () => false },
      },
      { provide: DashboardFocusStore, useValue: focusStore },
      { provide: MediaService, useValue: { getProductThumbnailUrl: () => null } },
      {
        provide: SaleDraftService,
        useValue: { drafts: signal([]), loadError: signal(null), loadedWorkspaceId: signal(null) },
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
      { provide: DashboardOverviewStore, useValue: overview },
      { provide: ExpenseRecurringService, useValue: { bookDueOnce } },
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
      expect(overview.load).toHaveBeenCalledOnce();
      expect(bookDueOnce).toHaveBeenLastCalledWith('2026-10-15');
      vi.advanceTimersByTime(1001);
      fixture.detectChanges();
      expect(overview.load).toHaveBeenCalledTimes(2);
      expect(overview.load.mock.lastCall![0].today.getDate()).toBe(16);
      expect(bookDueOnce).toHaveBeenLastCalledWith('2026-10-16');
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
    const today = new Date(2026, 8, 5);
    const answerFor = (range: 'month' | 'year') => {
      const request = { range, platform: 'all', today };
      answer(dashboardOverviewFromRecords(request, { sales: [historicalSale] }), request);
    };
    answerFor('month');
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.report().salesCount).toBe(0);

    const button = host.querySelector<HTMLButtonElement>('[data-expand-sales-period] button');
    expect(button).not.toBeNull();
    button!.click();
    fixture.detectChanges();
    expect(overview.load.mock.lastCall![0]).toMatchObject({ range: 'year', platform: 'all' });
    answerFor('year');
    fixture.detectChanges();

    expect(fixture.componentInstance.report()).toMatchObject({
      revenue: 42.98,
      salesCount: 1,
      grossProfit: null,
      salesWithoutCostCount: 1,
    });
    expect(saleLinks(host)).toHaveLength(1);
    expect(host.querySelector('app-dashboard-sales [title="Kosten noch offen"]')).not.toBeNull();
    for (const key of ['gross-profit', 'margin']) {
      const metric = host.querySelector(`[data-kpi="${key}"]`)!;
      expect(metric.querySelector('strong')?.textContent?.trim()).toBe('Offen');
      expect(metric.querySelector('[data-kpi-change]')).toBeNull();
    }
    expect(host.querySelector('[data-kpi="gross-profit"]')?.textContent).toContain(
      'Einkaufskosten offen',
    );
  });

  it('zeigt vier Kernkennzahlen und die letzten Verkäufe mit Umsatz, Datum und Plattform', () => {
    answerRows(
      [
        {
          date: '2026-08-30',
          articles: 'Nackenkissen',
          platform: 'ebay',
          revenue: 42.98,
          resultAfterDirectCosts: 20.09,
        },
      ],
      { revenue: 42.98, grossProfit: 20.09 },
    );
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
    expect(row.getAttribute('href')).toBe('/sales?saleId=sale-0');
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe('2026-08-30');
    expect(row.textContent).toContain('Nackenkissen');
    expect(row.textContent).toContain('eBay');
    expect(text(row)).toContain('42,98 €');
    expect(row.querySelector('[title^="Gewinn 20,09"]')).not.toBeNull();
  });

  it('wechselt mit der gewählten Kennzahl den Verlauf', () => {
    answerRows([{}], { revenue: 17 });
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const chart = () => host.querySelector('app-dashboard-trend [role="slider"]');
    expect(chart()?.getAttribute('aria-label')).toBe('Umsatz im Verlauf');
    host.querySelector<HTMLButtonElement>('[data-kpi="sales"]')!.click();
    fixture.detectChanges();
    expect(chart()?.getAttribute('aria-label')).toBe('Verkäufe im Verlauf');
    expect(host.querySelector('[data-kpi="sales"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('behält die Ablesestelle im Verlauf, wenn dieselbe Auswahl aktualisiert wird', () => {
    const today = new Date(2026, 8, 15);
    answer({}, { range: 'month', today });
    const fixture = createDashboard();
    const chart = fixture.nativeElement.querySelector('app-dashboard-trend [role="slider"]')!;
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    answer({ current: { ...emptyData.current, revenue: 5 } }, { range: 'month', today });
    fixture.detectChanges();
    expect(chart.getAttribute('aria-valuenow')).toBe('1');
    expect(chart.querySelector('[role="tooltip"]')).not.toBeNull();
    answer({}, { range: 'year', today });
    fixture.detectChanges();
    expect(chart.getAttribute('aria-valuenow')).toBe('9');
    expect(chart.querySelector('[role="tooltip"]')).toBeNull();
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
    answer({ current: { ...emptyData.current, revenue: 20, grossProfit: -3 } });
    const host = createDashboard().nativeElement as HTMLElement;
    const critical = (key: string) =>
      host.querySelector(`[data-kpi="${key}"] strong`)?.classList.contains('text-fb-critical');
    expect(critical('gross-profit')).toBe(true);
    expect(critical('revenue')).toBe(false);
  });

  it('bietet nur Plattformen mit Verkäufen in zentraler Reihenfolge an', () => {
    soldPlatforms.set(['ebay', 'vinted']);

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
    soldPlatforms.set(['ebay', 'vinted']);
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
    soldPlatforms.set(null);
    const fixture = createDashboard();
    const component = fixture.componentInstance;
    expect(component.platform()).toBe('vinted');
    expect(component.platformSelectOptions()).toContainEqual({ value: 'vinted', label: 'Vinted' });

    soldPlatforms.set(['ebay']);
    fixture.detectChanges();
    expect(component.platform()).toBe('all');
    expect(overview.load.mock.lastCall![0]).toMatchObject({ range: 'year', platform: 'all' });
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
    loaded.set(null);
    overview.error.set(new Error('offline'));
    const host = createDashboard().nativeElement as HTMLElement;
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'nicht vollständig geladen',
    );
    expect(host.querySelector('app-dashboard-trend')?.classList).toContain('invisible');
    expect(host.textContent).toContain('Diagrammdaten nicht verfügbar.');
    expect(host.textContent).toContain('Verkäufe nicht verfügbar.');
    expect(metricValues(host)).toEqual(['–', '–', '–', '–']);
    host.querySelector('app-dashboard-trend')!.remove();
    expect(host.textContent).not.toContain('0,00');
  });

  it('behält bestätigte leere Ergebnisse bei Aktualisierung und meldet den Fehler ohne Layoutwechsel', () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    const row = host.querySelector('.recent p');
    expect(row?.textContent).toContain('Keine bestätigten Verkäufe');
    overview.loading.set(true);
    fixture.detectChanges();
    expect(host.querySelector('.recent p')).toBe(row);
    expect(host.textContent).not.toContain('wird geladen');
    overview.loading.set(false);
    overview.error.set(new Error('offline'));
    fixture.detectChanges();
    expect(host.querySelector('.recent p')).toBe(row);
    expect(host.querySelector('[role=alert]')?.closest('.fixed')).not.toBeNull();
  });

  it('beschriftet Werte bis zur Antwort mit ihrer eigenen Auswahl', () => {
    const previous = { ...emptyData.current, sales: 1, revenue: 10, grossProfit: 6 };
    answer(
      { current: { ...emptyData.current, sales: 1, revenue: 17, grossProfit: 12 }, previous },
      { range: 'month' },
    );
    preferences.set({ range: 'month', platform: 'all' });
    const fixture = createDashboard();
    const trend = () => fixture.nativeElement.querySelector('app-dashboard-trend')?.textContent;
    fixture.componentInstance.setRange('year');
    fixture.detectChanges();
    expect(trend()).toContain('17,00');
    expect(trend()).toContain('zum Vormonat');
    answer({ current: { ...emptyData.current, sales: 2, revenue: 40, grossProfit: 12 }, previous });
    fixture.detectChanges();
    expect(trend()).toContain('40,00');
    expect(trend()).toContain('zum Vorjahr');
  });

  it('zeigt den gespeicherten Stand mit Zeitpunkt und lädt oder bucht erst nach der Prüfung', () => {
    accessConfirmed.set(false);
    storedAt.set(new Date(2026, 11, 24, 18, 42).getTime());
    try {
      const fixture = createDashboard();
      const host = fixture.nativeElement as HTMLElement;
      expect(host.textContent).toContain('Stand 24.12., 18:42');
      expect(overview.load).not.toHaveBeenCalled();
      expect(bookDueOnce).not.toHaveBeenCalled();
      accessConfirmed.set(true);
      storedAt.set(null);
      fixture.detectChanges();
      expect(host.textContent).not.toContain('Stand 24.12.');
      expect(overview.load).toHaveBeenCalledOnce();
      expect(bookDueOnce).toHaveBeenCalledOnce();
    } finally {
      storedAt.set(null);
    }
  });

  it('lädt nach einem Kontowechsel neu und zeigt bis dahin keine Werte', () => {
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('app-dashboard-trend')?.classList).not.toContain('invisible');
    currentWorkspace.set({ id: 'workspace-2' });
    loaded.set(null);
    fixture.detectChanges();
    expect(overview.load).toHaveBeenCalledTimes(2);
    expect(host.querySelector('app-dashboard-trend')?.classList).toContain('invisible');
    expect(metricValues(host)[0]).toBe('–');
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
    answerRows(Array.from({ length: 11 }, () => ({})));
    const fixture = createDashboard();
    const host = fixture.nativeElement as HTMLElement;
    expect(saleLinks(host)).toHaveLength(4);
    const pager = host.querySelector('[data-table-pager]') as HTMLElement;
    expect(pager.textContent).toContain('1–4 von 11');
    expect(overview.ensureRows).toHaveBeenLastCalledWith(8);

    pager.querySelector<HTMLElement>('[aria-label="Nächste Seite"]')!.click();
    fixture.detectChanges();
    expect(pager.textContent).toContain('5–8 von 11');
    expect(overview.ensureRows).toHaveBeenLastCalledWith(12);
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
