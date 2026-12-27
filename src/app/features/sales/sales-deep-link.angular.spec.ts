import { SALE_PLATFORM_OPTIONS } from '../../core/config/sale-platform-options';
import '@angular/compiler';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sale } from '../../core/models/flipbase.models';
import { InvoiceService } from '../../core/services/invoice.service';
import { CompanyDocumentError } from '../../core/models/company-document.models';
import { ReturnService } from './services/return.service';
import { SalesService } from '../../core/services/sales.service';
import { AuthService } from '../../core/services/auth.service';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { RecordTimelineService } from '../audit/services/record-timeline.service';
import { InventoryService } from '../../core/services/inventory.service';
import { StockService } from '../../core/services/stock.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { mergeSalePlatforms } from '../../core/models/sale-platforms';
import { EbaySaleActivityStore } from './services/ebay-sale-activity.store';
import { SaleDraftService } from './services/sale-draft.service';
import { MediaService } from '../../core/services/media.service';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { calculateStoredSaleMetrics } from '../../core/utils/sale-metrics';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { SalesComponent } from './sales.component';
import { salesListRow, salesPage } from '../../../test-support/sales-page.fixture';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';

let restore: () => void;
beforeAll(async () => {
  registerLocaleData(localeDe);
  restore = await prepareMarketplaceRendering([
    { type: SalesComponent, path: 'src/app/features/sales/sales.component.ts' },
  ]);
});
afterAll(() => {
  TestBed.resetTestingModule();
  restore?.();
});

function saleMetricCell(host: HTMLElement, rowSelector: string, label: string): Element | null {
  const column = [...host.querySelectorAll('thead th')].findIndex(
    (header) => header.textContent?.replace(/\s+/g, ' ').trim() === label,
  );
  expect(column).toBeGreaterThanOrEqual(0);
  return host.querySelector(rowSelector)?.querySelectorAll('td')[column] ?? null;
}

const workspace = { id: 'workspace-1' };
const SALE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SALE_ID = '22222222-2222-4222-8222-222222222222';
const linkedSale: Sale = {
  id: SALE_ID,
  record_number: 'VK-TEST-001',
  workspace_id: workspace.id,
  platform: 'ebay',
  sale_price: 33,
  sale_date: '2026-08-25',
  platform_fee: 3,
  shipping_cost: 5,
  packaging_cost: 0,
  other_costs: 0,
  net_profit: 13,
  roi: 65,
  holding_duration_days: 4,
  has_persisted_lines: true,
  lines: [
    {
      id: 'sale-line-1',
      sale_id: SALE_ID,
      inventory_item_id: 'item-1',
      title_snapshot: 'Tasse',
      quantity: 1,
      unit_sale_price: 33,
      line_total: 33,
      cost_of_goods_sold: 20,
      tax_mode: 'diff_25a',
    },
  ],
};

let sales = signal<Sale[]>([]);
let metricsForSale = vi.fn((value: Sale) => calculateStoredSaleMetrics(value));
let unexpectedRequest = vi.fn(() => {
  throw new Error('Dieser Routentest darf keine Serverabfrage starten.');
});
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
const originalFocus = HTMLElement.prototype.focus;
const originalMatchMedia = globalThis.matchMedia;

afterEach(() => {
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  HTMLElement.prototype.focus = originalFocus;
  globalThis.matchMedia = originalMatchMedia;
  expect(unexpectedRequest).not.toHaveBeenCalled();
});

beforeEach(() => {
  sales = signal<Sale[]>([]);
  metricsForSale = vi.fn((value: Sale) => calculateStoredSaleMetrics(value));
  unexpectedRequest = vi.fn(() => {
    throw new Error('Dieser Routentest darf keine Serverabfrage starten.');
  });
  const platforms = computed(() =>
    mergeSalePlatforms(
      [],
      sales().map((sale) => sale.platform),
    ),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [SalesComponent],
    providers: [
      provideRouter([{ path: 'sales', component: SalesComponent }]),
      provideTranslateService({ lang: 'de' }),
      // Die Route prüft Verkäufe und ihre Darstellung. Die eingebettete eBay-
      // Übersicht bekommt geladene lokale Zustände statt echter Hintergrundabrufe.
      {
        provide: InventoryService,
        useValue: { keepAllLoaded: vi.fn(), items: signal([]) } satisfies Pick<
          InventoryService,
          'items' | 'keepAllLoaded'
        >,
      },
      {
        provide: StockService,
        useValue: {
          positions: signal([]),
          lots: signal([]),
          loadedWorkspaceId: signal<string | null>(workspace.id),
          loadPositions: vi.fn(async () => undefined),
        } satisfies Pick<
          StockService,
          'positions' | 'lots' | 'loadedWorkspaceId' | 'loadPositions'
        >,
      },
      {
        provide: SaleDraftService,
        useValue: {
          drafts: signal([]),
          loadedWorkspaceId: signal(null),
          loadError: signal<string | null>(null),
          load: vi.fn(async () => undefined),
        } satisfies Pick<SaleDraftService, 'drafts' | 'loadedWorkspaceId' | 'loadError' | 'load'>,
      },
      {
        provide: EbaySaleActivityStore,
        useValue: {
          drafts: signal([]),
          reservations: signal([]),
          error: signal<string | null>(null),
          loading: signal(false),
          resolving: signal(false),
          reload: vi.fn(async () => undefined),
        } satisfies Pick<
          EbaySaleActivityStore,
          'drafts' | 'reservations' | 'error' | 'loading' | 'resolving' | 'reload'
        >,
      },
      {
        provide: SalePlatformsService,
        useValue: {
          options: platforms,
          error: signal<string | null>(null),
          reload: vi.fn(async () => undefined),
          label: (value: string) =>
            platforms().find((platform) => platform.value === value)?.label ?? value,
        } satisfies Pick<SalePlatformsService, 'options' | 'error' | 'reload' | 'label'>,
      },
      {
        provide: AuthService,
        useValue: { currentUser: signal(null) } satisfies Pick<AuthService, 'currentUser'>,
      },
      {
        provide: SupabaseService,
        useValue: {
          client: {
            from: unexpectedRequest,
            rpc: (name: string, parameters: { p_search?: string }) => {
              if (name !== 'read_sales_page') return unexpectedRequest();
              const own = sales().filter((sale) => sale.workspace_id === workspace.id);
              return {
                abortSignal: async () => ({
                  data: salesPage(own, parameters.p_search),
                  error: null,
                }),
              };
            },
            auth: { getUser: unexpectedRequest, updateUser: unexpectedRequest },
          },
        },
      },
      {
        provide: SalesService,
        useValue: {
          changeCount: signal(0),
          loadSale: vi.fn(async (id: string) => sales().find((sale) => sale.id === id)),
          metricsForSale,
        },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace: signal(workspace) } },
      {
        provide: MediaService,
        useValue: {
          getProductThumbnailUrl: (path: string) => 'https://example.test/' + path,
          reportProductThumbnailFailure: vi.fn(),
        } satisfies Pick<MediaService, 'getProductThumbnailUrl' | 'reportProductThumbnailFailure'>,
      },
      {
        provide: ReturnService,
        useValue: { processReturn: vi.fn(), loadReturn: vi.fn() },
      },
      {
        provide: InvoiceService,
        useValue: { invoices: signal([]), generateInvoiceForSale: vi.fn() },
      },
      {
        provide: ToastService,
        useValue: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
      },
      {
        provide: SyncStatusService,
        useValue: {
          isCentrallyReported: () => false,
          onSuspectedSessionEnd: () => undefined,
        },
      },
    ],
  });
});

async function openSales(url = '/sales'): Promise<RouterTestingHarness> {
  const harness = await RouterTestingHarness.create(url);
  await harness.fixture.whenStable();
  return harness;
}

describe('SalesComponent – verlinkter Verkauf', () => {
  it('zeigt Entwürfe auch ohne offene Verkäufe', () => {
    TestBed.overrideProvider(PageLayoutService, {
      useValue: { widescreen: signal(false) },
    });
    TestBed.inject(SaleDraftService).loadedWorkspaceId.set(workspace.id);
    const fixture = TestBed.createComponent(SalesComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const summary = host.querySelector('app-sale-draft-list summary');
    expect(summary?.textContent?.trim()).toMatch(/^Entwürfe\s*0$/);
    expect(host.querySelector('app-sale-draft-list details[open]')).toBeNull();
  });

  it('wechselt Kennzahlen und Positionen mit der ausgewählten Tabellenzeile', async () => {
    const list = vi
      .fn<RecordTimelineService['list']>()
      .mockResolvedValue({ entries: [], nextCursor: null });
    TestBed.overrideProvider(RecordTimelineService, { useValue: { list } });
    TestBed.overrideProvider(PageLayoutService, {
      useValue: { widescreen: signal(true) },
    });
    sales.set([
      linkedSale,
      {
        ...linkedSale,
        id: OTHER_SALE_ID,
        sale_price: 66,
        holding_duration_days: 7,
        lines: linkedSale.lines?.map((line) => ({
          ...line,
          id: 'line-2',
          sale_id: OTHER_SALE_ID,
          title_snapshot: 'Teller',
          quantity: 2,
          line_total: 66,
        })),
      },
    ]);
    const fixture = TestBed.createComponent(SalesComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const count = () =>
      host.querySelector('app-merchandise-summary .metric-value')?.textContent?.trim();
    expect(count()).toBe('–');
    await fixture.whenStable();
    expect(count()).toBe('2');
    const select = async (id: string) => {
      host.querySelector<HTMLElement>('#sale-desktop-' + id)!.click();
      await fixture.whenStable();
      return host.querySelector('app-sale-detail-summary')!.textContent?.replace(/\s+/g, ' ');
    };
    const first = await select(SALE_ID);
    expect(first).toContain('Tasse');
    expect(first).toContain('33,00');
    expect(first).toContain('1 Stk. · 4 Tage');
    const second = await select(OTHER_SALE_ID);
    expect(second).toContain('Teller');
    expect(second).toContain('66,00');
    expect(second).toContain('2 Stk. · 7 Tage');
    fixture.componentInstance.searchQuery.set('Teller');
    await vi.waitFor(() => expect(count()).toBe('1'));
    expect(list.mock.calls.map(([, kind, id]) => [kind, id])).toEqual([
      ['sale', SALE_ID],
      ['sale', OTHER_SALE_ID],
    ]);
  });

  it('übergibt die verbleibende Erstattung an den Retourendialog und übernimmt seine Auswahl', async () => {
    const fixture = TestBed.createComponent(SalesComponent);
    const component = fixture.componentInstance;
    const submit = vi.spyOn(component, 'onSubmitReturn').mockResolvedValue();
    sales.set([{ ...linkedSale, refund_amount: 8 }]);
    await component.openReturnModal(SALE_ID);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const modes = host.querySelectorAll<HTMLButtonElement>(
      'app-sale-return-modal app-segmented-choice button',
    );
    expect(component.returnForm.controls.refundAmount.value).toBe(25);
    expect(modes[0].textContent).toContain('25,00');
    modes[1].click();
    fixture.detectChanges();
    expect(component.returnForm.controls.isFullRefund.value).toBe(false);
    component.returnForm.controls.refundAmount.setValue(5);
    modes[0].click();
    fixture.detectChanges();
    expect(component.returnForm.controls.refundAmount.value).toBe(25);
    const modal = host.querySelector('app-sale-return-modal')!;
    const reason = modal.querySelector('[aria-label="Grund der Rückabwicklung"]');
    expect(reason).not.toBeNull();
    expect(modal.querySelector<HTMLLabelElement>('label[for="sales-return-reason"]')?.control).toBe(
      reason,
    );
    expect(modal.querySelector('#sales-refund-amount')?.getAttribute('aria-label')).toBe(
      'Erstattungsbetrag in Euro',
    );
    expect(modal.querySelectorAll('input[type="radio"]')).toHaveLength(4);
    modal.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await fixture.whenStable();
    expect(submit).toHaveBeenCalledOnce();
    modal.querySelector<HTMLButtonElement>('button[aria-label="Dialog schließen"]')!.click();
    fixture.detectChanges();
    expect(host.querySelector('app-sale-return-modal')).toBeNull();
  });
  it('zeigt das gespeicherte Artikelbild in Desktop-Tabelle und Mobilansicht', async () => {
    const lines = linkedSale.lines ?? [];
    sales.set([
      {
        ...linkedSale,
        lines: lines.map((line) => ({
          ...line,
          catalog_product: {
            catalog_product_media: [
              { id: 'secondary', storage_path: 'seite.webp', is_primary: false, sort_order: 0 },
              { id: 'primary', storage_path: 'tasse.webp', is_primary: true, sort_order: 1 },
            ],
          },
        })),
      },
    ]);
    const fixture = TestBed.createComponent(SalesComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    const thumbnail = 'img[src="https://example.test/tasse.webp"]';
    expect(host.querySelector('#sale-desktop-' + SALE_ID + ' ' + thumbnail)).toBeTruthy();
    expect(host.querySelector('#sale-mobile-' + SALE_ID + ' ' + thumbnail)).toBeTruthy();
  });
  it('zeigt fehlende Rechnungsangaben mit einem direkten Weg zu den Einstellungen', async () => {
    const invoiceService = TestBed.inject(InvoiceService);
    vi.mocked(invoiceService.generateInvoiceForSale).mockResolvedValue({
      data: null,
      error: new CompanyDocumentError(['city', 'taxIdentifier']),
      created: false,
      reportedBySyncStatus: false,
    });
    const fixture = TestBed.createComponent(SalesComponent);
    sales.set([linkedSale]);
    await fixture.componentInstance.openInvoiceForSale(SALE_ID);
    fixture.detectChanges();
    const alert = (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Ort');
    expect(alert?.textContent).toContain('Steuernummer oder Umsatzsteuer-ID');
    expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/settings/company');
    expect(fixture.componentInstance.invoiceActionLabel(salesListRow(linkedSale))).toBe(
      'Rechnung erstellen',
    );
  });
  it('zeigt den Verkaufsfilter kompakt ohne Zähler', () => {
    const fixture = TestBed.createComponent(SalesComponent);
    fixture.detectChanges();

    expect(
      fixture.componentInstance.platformFilterOptions().map(({ value, label }) => ({
        value,
        label,
      })),
    ).toEqual([
      { value: 'all', label: 'Alle Plattformen' },
      { value: 'returned', label: 'Retouren' },
      ...SALE_PLATFORM_OPTIONS.map(({ value, label }) => ({ value, label })),
    ]);
  });

  it('verwendet im Verkaufsjournal klare Kennzahlen und keine ROI-Dominanz', async () => {
    sales.set([linkedSale]);

    const harness = await openSales();
    const host = harness.routeNativeElement as HTMLElement;
    const headers = [...host.querySelectorAll('thead th')].map((header) =>
      header.textContent?.replace(/\s+/g, ' ').trim(),
    );

    expect(headers).toEqual([
      'Verkaufsnummer',
      'Datum',
      'Artikel',
      'Menge',
      'Plattform',
      'Verkaufsbetrag',
      'Gewinn',
      'Marge',
      'Aktionen',
    ]);
    expect(host.querySelector('thead abbr')?.getAttribute('title')).toBe(
      'Verkaufsbetrag abzüglich Einkaufskosten und sämtlicher Verkaufskosten. Betriebsausgaben und Steuern sind nicht abgezogen.',
    );
    const row = host.querySelector('#sale-desktop-' + SALE_ID);
    expect(row?.querySelectorAll('td')[1]?.textContent).toContain('25.08.2026');
    expect(row?.querySelectorAll('td')[2]?.textContent).toContain('Tasse');
    expect(row?.querySelectorAll('td')[0]?.textContent).toContain('VK-TEST-001');
    expect(host.textContent).not.toContain('Durchschnittliche Marge');
    expect(
      host.querySelector('[data-testid="sales-result-kpi"]')?.parentElement?.textContent,
    ).not.toContain('Haltedauer');
    expect(host.textContent).not.toContain('ROI');
    expect(host.textContent).not.toContain('Nettogewinn');
  });

  it('verlinkt jede Verkaufszeile in Desktop- und Mobilansicht direkt zum Einzelbeleg', async () => {
    sales.set([linkedSale]);

    const harness = await openSales();
    const triggers =
      harness.routeNativeElement?.querySelectorAll<HTMLButtonElement>(
        'app-table-action-menu > app-button > button',
      ) ?? [];
    expect(triggers).toHaveLength(2);
    for (const trigger of triggers) {
      trigger.click();
      harness.detectChanges();
      const link = trigger
        .closest('app-table-action-menu')
        ?.querySelector<HTMLAnchorElement>('[data-sale-audit-print-link] a');
      expect(link?.getAttribute('href')).toBe(
        '/settings/data/print?entityType=sale&entityId=' + SALE_ID,
      );
      expect(link?.getAttribute('aria-label')).toContain('Tasse');
      trigger.click();
      harness.detectChanges();
    }
  });

  it.each([
    { revenue: 33, amount: '5,00', tone: 'text-fb-success' },
    { revenue: 10, amount: '-18,00', tone: 'text-fb-finance-negative' },
    { revenue: 28, amount: '0,00', tone: 'text-fb-text-primary' },
  ])(
    'markiert ein Verkaufsergebnis mit $revenue € in beiden Tabellenansichten korrekt',
    async ({ revenue, amount, tone }) => {
      sales.set([
        {
          ...linkedSale,
          sale_price: revenue,
          lines: linkedSale.lines?.map((line) => ({
            ...line,
            unit_sale_price: revenue,
            line_total: revenue,
            inventory_item: {
              id: 'item-1',
              workspace_id: workspace.id,
              title: 'Tasse',
              condition: 'used' as const,
              status: 'sold' as const,
              allocated_purchase_cost: 20,
              purchase: {
                id: 'purchase-1',
                workspace_id: workspace.id,
                type: 'single' as const,
                title: 'Tasse',
                purchase_date: '2026-08-01',
                purchase_price: 20,
                cost_allocation_mode: 'manual' as const,
                entry_status: 'finalized' as const,
              },
            },
          })),
        },
      ]);

      const harness = await openSales();
      const host = harness.routeNativeElement as HTMLElement;
      const desktopProfit = saleMetricCell(host, '#sale-desktop-' + SALE_ID, 'Gewinn');
      const mobileResultLabel = [
        ...host.querySelectorAll('#sale-mobile-' + SALE_ID + ' span'),
      ].find((label) => label.textContent?.trim() === 'Gewinn');
      const mobileProfit = mobileResultLabel?.nextElementSibling;

      expect(desktopProfit?.textContent).toContain(amount);
      expect(desktopProfit?.className).toContain(tone);
      expect(mobileProfit?.className).toContain(tone);
      if (revenue === 28) {
        expect(desktopProfit?.className).not.toMatch(/text-fb-finance-(positive|negative)/);
        expect(mobileProfit?.className).not.toMatch(/text-fb-finance-(positive|negative)/);
      }
    },
  );

  it('kennzeichnet einen Altverkauf ohne belegbaren Wareneinsatz als offen', async () => {
    sales.set([
      {
        ...linkedSale,
        id: 'sale-without-cost-basis',
        lines: [],
        has_persisted_lines: false,
        inventory_item: undefined,
      },
    ]);

    const harness = await openSales();
    expect(harness.routeNativeElement?.textContent).toContain('Kosten noch offen');
    expect(
      harness.routeNativeElement?.querySelector('[data-testid="sales-result-kpi"]')?.textContent,
    ).toContain('Zu prüfen');
    expect(
      saleMetricCell(harness.routeNativeElement as HTMLElement, 'tbody tr', 'Gewinn')?.className,
    ).not.toMatch(/text-fb-finance-(positive|negative)/);
  });

  it.each(['/sales?saleId=https://evil.example', '/sales?saleId=' + OTHER_SALE_ID])(
    'ignoriert einen ungültigen oder workspacefremden Zielverkauf: %s',
    async (url) => {
      sales.set([{ ...linkedSale, id: OTHER_SALE_ID, workspace_id: 'workspace-foreign' }]);
      const harness = await openSales(url);

      expect(
        harness.routeNativeElement?.querySelector('[data-sale-highlighted="true"]'),
      ).toBeNull();
    },
  );

  it.each([
    { matches: true, expectedTarget: 'sale-desktop-' + SALE_ID },
    { matches: false, expectedTarget: 'sale-mobile-' + SALE_ID },
  ])(
    'fokussiert beim direkten Reload für matchMedia=$matches genau das sichtbare Ziel',
    async ({ matches, expectedTarget }) => {
      const focus = vi.fn();
      const scrollIntoView = vi.fn();
      HTMLElement.prototype.focus = focus;
      HTMLElement.prototype.scrollIntoView = scrollIntoView;
      globalThis.matchMedia = vi.fn().mockReturnValue({ matches }) as typeof matchMedia;
      sales.set([linkedSale]);

      const harness = await openSales('/sales?saleId=' + SALE_ID);

      await vi.waitFor(() => {
        expect(focus).toHaveBeenCalledOnce();
        expect((focus.mock.instances[0] as HTMLElement).id).toBe(expectedTarget);
        expect(scrollIntoView).toHaveBeenCalledOnce();
        expect(harness.routeNativeElement?.querySelectorAll(`#${expectedTarget}`)).toHaveLength(1);
      });
    },
  );

  it('fokussiert den Verkauf nach einem echten Komponenten-Neustart erneut', async () => {
    const focus = vi.fn();
    HTMLElement.prototype.focus = focus;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    globalThis.matchMedia = vi.fn().mockReturnValue({ matches: true }) as typeof matchMedia;
    sales.set([linkedSale]);
    const harness = await openSales('/sales?saleId=' + SALE_ID);
    await vi.waitFor(() => expect(focus).toHaveBeenCalledTimes(1));

    await harness.navigateByUrl('/');
    await harness.navigateByUrl('/sales?saleId=' + SALE_ID, SalesComponent);

    await vi.waitFor(() => expect(focus).toHaveBeenCalledTimes(2));
    expect((focus.mock.instances[1] as HTMLElement).id).toBe('sale-desktop-' + SALE_ID);
  });

  it('passt sichtbare Spalten dynamisch an wenn eine Spalte ausgeblendet wird', async () => {
    sales.set([linkedSale]);

    const harness = await RouterTestingHarness.create();
    const comp = await harness.navigateByUrl('/sales', SalesComponent);
    await harness.fixture.whenStable();

    expect(comp.isColumnVisible('quantity')).toBe(true);
    comp.toggleColumnVisibility('quantity');
    harness.detectChanges();

    expect(comp.isColumnVisible('quantity')).toBe(false);

    const host = harness.routeNativeElement as HTMLElement;
    const headers = [...host.querySelectorAll('thead th')].map((header) =>
      header.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(headers).not.toContain('Menge');
  });

  it('bündelt Plattform- und Retourenfilter in einem Dropdown statt einzelner Plattformbuttons', async () => {
    sales.set([linkedSale]);

    const harness = await openSales();
    const host = harness.routeNativeElement as HTMLElement;
    const filter = host.querySelector('[data-sales-platform-filter]');

    expect(filter).not.toBeNull();
    expect(filter?.textContent).toContain('Alle');
    expect(filter?.textContent).not.toContain('Alle Verkäufe');
    expect(filter?.textContent).not.toMatch(/\(\d+\)/);
    expect(filter?.querySelector('app-marketplace-platform-identity')).toBeNull();
    expect(host.querySelector('[aria-label="Verkaufsansicht"]')).toBeNull();
  });

  it('zeigt die Dashboard-Plattformidentität in Desktop- und Mobilansicht', async () => {
    sales.set([linkedSale]);

    const harness = await openSales();
    const host = harness.routeNativeElement as HTMLElement;
    const identities = [...host.querySelectorAll('[data-sales-platform-identity]')];

    expect(identities).toHaveLength(2);
    for (const identity of identities) {
      expect(identity.textContent).toContain('eBay');
      expect(identity.querySelector('span.sr-only')?.textContent).toBe('eBay');
      expect(identity.querySelector('img')?.getAttribute('src')).toBe('/images/platforms/ebay.svg');
    }
  });
  it('zeigt eigene Plattformen ohne Logo als Text und verschiebt ausgeblendete Spalten nicht zum Artikeltitel', async () => {
    sales.set([{ ...linkedSale, platform: 'Flohmarkt' }]);
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/sales', SalesComponent);
    await harness.fixture.whenStable();
    const host = harness.routeNativeElement as HTMLElement;
    for (const identity of host.querySelectorAll('[data-sales-platform-identity]')) {
      expect(identity.textContent).toContain('Flohmarkt');
      expect(identity.querySelector('img')).toBeNull();
      expect(identity.querySelector('.sr-only')).toBeNull();
    }
    component.toggleColumnVisibility('record_number');
    component.toggleColumnVisibility('platform');
    harness.detectChanges();
    const title = host.querySelector('#sale-desktop-' + SALE_ID + ' td:nth-child(2)');
    expect(title?.textContent).toContain('Tasse');
    expect(title?.textContent).not.toContain('VK-TEST-001');
    expect(title?.textContent).not.toContain('Flohmarkt');
  });
});
