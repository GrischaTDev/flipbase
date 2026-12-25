import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { TaxPeriodSummaryComponent } from './components/tax-period-summary/tax-period-summary.component';
import '@angular/compiler';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountingComponent } from './accounting.component';
import { TaxCalculationResult } from '../../core/models/flipbase.models';
import { TaxEngineService } from './services/tax-engine.service';
import { TaxAdvisorService } from './services/tax-advisor.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalesService } from '../../core/services/sales.service';
import { BankReconciliationService } from './services/bank-reconciliation.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { ACCOUNTING_TABLE_CONFIG } from '../../core/config/table-defaults.config';
import type { BankTransaction } from '../../core/models/bank-reconciliation.models';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { CustomSearchInputComponent } from '../../shared/components/custom-search-input/custom-search-input.component';
import { TableColumnMenuComponent } from '../../shared/components/table-column-menu/table-column-menu.component';
import { TableSortHeaderComponent } from '../../shared/components/table-sort-header/table-sort-header.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { DataTableComponent } from '../../shared/components/data-table/data-table.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { TableActionButtonComponent } from '../../shared/components/table-action-button/table-action-button.component';
import { readTestComponentResource } from '../../../test-support/test-component-resources';

interface InputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
}
const snapshots = new Map<unknown, InputMetadata>();
function registerInputs(component: unknown, names: string[]) {
  const metadata = (component as { ɵcmp: InputMetadata }).ɵcmp;
  snapshots.set(component, { inputs: metadata.inputs, declaredInputs: metadata.declaredInputs });
  metadata.inputs = {
    ...metadata.inputs,
    ...Object.fromEntries(names.map((name) => [name, [name, 1, null]])),
  };
  metadata.declaredInputs = {
    ...metadata.declaredInputs,
    ...Object.fromEntries(names.map((name) => [name, name])),
  };
}

beforeAll(async () => {
  registerLocaleData(localeDe);
  await ɵresolveComponentResources(readTestComponentResource);
  registerInputs(TaxPeriodSummaryComponent, ['summary', 'salesCount', 'reviewCount']);
  registerInputs(PageHeaderComponent, ['appearance', 'title', 'subtitle', 'icon']);
  registerInputs(CardComponent, ['padding', 'rounded', 'variant']);
  registerInputs(DataTableComponent, [
    'ariaLabel',
    'searchValue',
    'searchPlaceholder',
    'searchAriaLabel',
    'searchEnabled',
    'toolbarVisible',
    'columns',
    'sortOptions',
    'currentSort',
    'viewModified',
    'loading',
    'errorMessage',
    'hasRows',
    'loadingText',
    'emptyTitle',
    'emptyText',
  ]);
  registerInputs(ButtonComponent, [
    'link',
    'queryParams',
    'variant',
    'tone',
    'size',
    'icon',
    'iconOnly',
    'disabled',
    'ariaLabel',
    'ariaPressed',
    'title',
  ]);
  registerInputs(TableActionButtonComponent, [
    'icon',
    'label',
    'tone',
    'disabled',
    'loading',
    'link',
    'href',
    'queryParams',
  ]);
  registerInputs(CustomSelectComponent, [
    'options',
    'value',
    'variant',
    'widthClass',
    'ariaLabel',
    'size',
  ]);
  registerInputs(CustomSearchInputComponent, [
    'value',
    'placeholder',
    'ariaLabel',
    'variant',
    'size',
  ]);
  registerInputs(TableColumnMenuComponent, [
    'columns',
    'sortOptions',
    'currentSort',
    'viewModified',
  ]);
  registerInputs(TableSortHeaderComponent, ['label', 'sortField', 'currentSort', 'description']);
  registerInputs(BadgeComponent, ['tone', 'marker', 'mono']);
});
afterAll(() => {
  TestBed.resetTestingModule();
  for (const [component, snapshot] of snapshots) {
    const metadata = (component as { ɵcmp: InputMetadata }).ɵcmp;
    metadata.inputs = snapshot.inputs;
    metadata.declaredInputs = snapshot.declaredInputs;
  }
});

const complete: TaxCalculationResult = {
  calculation_status: 'complete',
  tax_purchase_cost: 100,
  tax_margin: 20,
  sale_id: 'sale-1',
  item_title: 'Artikel A',
  sale_date: '2026-08-20',
  tax_mode: 'diff_25a',
  gross_revenue: 120,
  shipping_revenue: 0,
  shipping_cost: 0,
  total_purchase_cost: 110,
  gross_margin: 10,
  tax_base: 16.81,
  vat_amount: 3.19,
  input_tax_deductible: 0,
  net_tax_liability: 3.19,
  net_profit_after_tax: 6.81,
  invoice_clause: '§ 25a',
};

describe('Steuerjournal – ungeklärte Kosten', () => {
  const params = new BehaviorSubject(convertToParamMap({}));
  const navigate = (bereich: string) => params.next(convertToParamMap({ bereich }));
  const results = signal<TaxCalculationResult[]>([]);
  const transactions = signal<BankTransaction[]>([]);
  const role = signal<string | null>('owner');
  beforeEach(() => {
    TestBed.resetTestingModule();
    params.next(convertToParamMap({}));
    results.set([]);
    transactions.set([]);
    role.set('owner');
    TestBed.configureTestingModule({
      imports: [AccountingComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: params } },
        {
          provide: TaxEngineService,
          useValue: {
            allTaxCalculations: results,
            summarizePeriod: () => ({
              gross_revenue: 120,
              total_cost_of_goods_sold: 0,
              total_gross_margin: 0,
              total_vat_due: 0,
            }),
          },
        },
        {
          provide: TaxAdvisorService,
          useValue: {
            advisorConfig: () => ({
              firmName: '',
              advisorEmail: '',
              clientNumber: '',
              consultantNumber: '',
              skrStandard: 'SKR03',
            }),
            isPreparingReport: signal(false),
          },
        },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'w', name: 'Test' }), currentRole: role },
        },
        { provide: PurchaseService, useValue: { purchases: signal([]) } },
        {
          provide: SalesService,
          useValue: {
            keepAllLoaded: vi.fn(),
            sales: signal([]),
            loadedWorkspaceId: signal('w'),
            isLoading: signal(false),
            loadError: signal(null),
          },
        },
        {
          provide: BankReconciliationService,
          useValue: {
            transactions,
            summary: () => ({
              totalCount: transactions().length,
              totalIncome: 0,
              totalExpense: 0,
              matchedCount: 0,
              bookedCount: 0,
              openCount: transactions().length,
              autoMatchRate: 0,
            }),
          },
        },
        {
          provide: TablePreferencesService,
          useValue: {
            getTableConfig: () => ACCOUNTING_TABLE_CONFIG,
            getTablePreferences: () =>
              signal({
                columns: ACCOUNTING_TABLE_CONFIG.defaultColumns,
                sort: ACCOUNTING_TABLE_CONFIG.defaultSort,
              }),
          },
        },
      ],
    });
  });

  it('öffnet bei Kleinunternehmern das Jahr und lässt die Fachansicht erreichbar', () => {
    const currentWorkspace = signal({ id: 'k', tax_mode: 'kleinunternehmer_19' });
    TestBed.overrideProvider(WorkspaceService, {
      useValue: { currentWorkspace, currentRole: role },
    });
    const page = TestBed.createComponent(AccountingComponent).componentInstance;
    expect(page.annual()).toBe(true);
    const today = new Date();
    expect(page.selectedYear()).toBe(today.getFullYear() - (today.getMonth() === 0 ? 1 : 0));
    expect(page.selectedPeriod()).toBe('all');
    expect(page.activeTab()).toBe('jahr');
    for (const section of ['journal', 'datev', 'bank']) {
      navigate(section);
      expect(page.activeTab()).toBe(section);
      expect(page.annual()).toBe(false);
    }
    navigate('jahr');
    expect(page.annual()).toBe(true);
    currentWorkspace.set({ id: 'r', tax_mode: 'regular_19' });
    expect(page.annual()).toBe(false);
    currentWorkspace.set({ id: 'd', tax_mode: 'diff_25a' });
    expect(page.annual()).toBe(false);
  });

  it('öffnet ohne Bankzugriff keine leere Bankseite und fängt unbekannte Bereiche ab', () => {
    role.set('accountant');
    const page = TestBed.createComponent(AccountingComponent).componentInstance;
    for (const section of ['bank', 'unbekannt', 'jahr']) {
      navigate(section);
      expect(page.activeTab()).toBe('journal');
    }
    navigate('datev');
    expect(page.activeTab()).toBe('datev');
  });

  it('zeigt Prüfen statt unbekannter Nullbeträge und sperrt Export und Druck', () => {
    results.set([
      {
        ...complete,
        calculation_status: 'needs_review',
        tax_purchase_cost: null,
        tax_margin: null,
        tax_base: 0,
        vat_amount: 0,
        net_tax_liability: 0,
        net_profit_after_tax: 0,
      },
    ]);
    const fixture = TestBed.createComponent(AccountingComponent);
    fixture.componentInstance.selectedYear.set(2026);
    fixture.componentInstance.selectedPeriod.set('08');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="status"]')?.textContent).toContain('1 Position prüfen');
    expect(element.textContent).toContain('Export gesperrt');
    const cells = Array.from(element.querySelectorAll('tbody td')).map((cell) =>
      cell.textContent?.trim(),
    );
    expect(cells.slice(4, 8)).toEqual(['Prüfen', 'Prüfen', 'Prüfen', 'Prüfen']);
    const marginCell = element.querySelectorAll('tbody td')[5];
    expect(marginCell.classList.contains('text-fb-text-secondary')).toBe(true);
    expect(marginCell.classList.contains('text-fb-success')).toBe(false);
    expect(element.querySelectorAll('tbody td')[7].classList.contains('text-fb-text-primary')).toBe(
      true,
    );
    const actions = Array.from(element.querySelectorAll('button')).filter((button) =>
      /DATEV EXTF CSV|§ 25a Journal|Kanzleidaten/.test(button.textContent ?? ''),
    );
    expect(actions.map((button) => button.textContent?.trim())).toEqual(['§ 25a Journal']);
    expect(actions.every((button) => button.disabled)).toBe(true);
    expect(element.querySelectorAll('[data-finance-value]')).toHaveLength(4);
    expect(
      Array.from(element.querySelectorAll('[data-finance-value]'))
        .slice(1)
        .every((value) => value.textContent?.trim() === 'Prüfen'),
    ).toBe(true);
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    fixture.componentInstance.printInvoice();
    expect(print).not.toHaveBeenCalled();
    print.mockRestore();
  });

  it('zeigt die steuerlichen Beträge je Position und zählt einen Mehrpositionsverkauf nur einmal', () => {
    results.set([
      complete,
      {
        ...complete,
        item_title: 'Artikel B',
        tax_purchase_cost: 50,
        tax_margin: -10,
        gross_revenue: 40,
        tax_base: 0,
        vat_amount: 0,
      },
    ]);
    const fixture = TestBed.createComponent(AccountingComponent);
    fixture.componentInstance.selectedYear.set(2026);
    fixture.componentInstance.selectedPeriod.set('08');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.salesCount()).toBe(1);
    expect(element.querySelectorAll('tbody tr')).toHaveLength(2);
    const cells = Array.from(element.querySelector('tbody tr')!.querySelectorAll('td')).map(
      (cell) => cell.textContent?.trim(),
    );
    expect(cells[4]).toContain('100,00');
    expect(cells[5]).toContain('20,00');
    expect(cells[6]).toContain('16,81');
    expect(cells[7]).toContain('3,19');
    const rows = element.querySelectorAll('tbody tr');
    expect(rows[0].querySelectorAll('td')[5].classList.contains('text-fb-success')).toBe(true);
    expect(rows[1].querySelectorAll('td')[5].classList.contains('text-fb-finance-negative')).toBe(
      true,
    );
    expect(rows[1].querySelectorAll('td')[5].classList.contains('text-fb-success')).toBe(false);
    expect(element.querySelector('[role="status"]')?.textContent).toContain(
      'Ohne Vorsteuer und nachträgliche Korrekturen',
    );
    expect(
      Array.from(element.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('§ 25a Journal'),
      )?.disabled,
    ).toBe(false);
  });

  it('zeigt Ein- und Ausgänge im Bankjournal mit lesbaren Finanzfarben und Null neutral', () => {
    transactions.set(
      [5, -7, 0].map((amount, index) => ({
        id: `bank-${index}`,
        bookingDate: '2026-08-20',
        counterpartyName: 'Testkonto',
        purpose: 'Testbuchung',
        amount,
        currency: 'EUR',
        status: 'pending' as const,
      })),
    );
    const fixture = TestBed.createComponent(AccountingComponent);
    navigate('bank');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const table = [...element.querySelectorAll('table')].find(
      (candidate) =>
        candidate.querySelector('caption')?.textContent?.trim() === 'Banktransaktionen',
    );
    const amounts = [...(table?.querySelectorAll('tbody tr') ?? [])].map((row) =>
      row.querySelector('td:nth-child(4) span'),
    );

    expect(amounts).toHaveLength(3);
    expect(amounts[0]?.className).toContain('text-fb-success');
    expect(amounts[1]?.className).toContain('text-fb-finance-negative');
    expect(amounts[2]?.className).toContain('text-fb-text-primary');
    expect(amounts[2]?.className).not.toMatch(/text-fb-finance-(positive|negative)/);
  });
  it('zeigt dem Steuerberater Bankumsätze ohne Import-, Buchungs- und Versandknöpfe', () => {
    transactions.set([
      {
        id: 'bank-1',
        bookingDate: '2026-08-20',
        counterpartyName: 'Testkonto',
        purpose: 'Testbuchung',
        amount: 5,
        currency: 'EUR',
        status: 'pending' as const,
      },
    ]);
    const labels = (fixture: { nativeElement: HTMLElement }) =>
      [...fixture.nativeElement.querySelectorAll('button')].map(
        (button) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '',
      );

    const owner = TestBed.createComponent(AccountingComponent);
    navigate('bank');
    owner.detectChanges();
    expect(labels(owner)).toEqual(
      expect.arrayContaining(['Datei auswählen', 'Transaktion zuweisen', 'Transaktion ignorieren']),
    );

    role.set('accountant');
    const accountant = TestBed.createComponent(AccountingComponent);
    accountant.detectChanges();
    expect(accountant.componentInstance.canEdit()).toBe(false);
    const shown = labels(accountant).join('|');
    expect(accountant.nativeElement.textContent).toContain('Testbuchung');
    for (const hidden of [
      'Datei auswählen',
      'Kontoauszug zurücksetzen',
      'Transaktion zuweisen',
      'Transaktion ignorieren',
    ])
      expect(shown).not.toContain(hidden);
  });

  it('vertraut Datensätzen ohne Berechnungsstatus nicht', () => {
    const legacyResult = { ...complete };
    Reflect.deleteProperty(legacyResult, 'calculation_status');
    results.set([legacyResult]);
    const fixture = TestBed.createComponent(AccountingComponent);
    fixture.componentInstance.selectedYear.set(2026);
    fixture.componentInstance.selectedPeriod.set('08');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.reviewCount()).toBe(1);
    const cells = Array.from(element.querySelectorAll('tbody td')).map((cell) =>
      cell.textContent?.trim(),
    );
    expect(cells.slice(6, 8)).toEqual(['Prüfen', 'Prüfen']);
    expect(
      Array.from(element.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('§ 25a Journal'),
      )?.disabled,
    ).toBe(true);
  });
  it('verwendet die Mehrzahl bei mehreren ungeprüften Positionen', () => {
    results.set([
      { ...complete, calculation_status: 'needs_review' },
      { ...complete, item_title: 'Artikel B', calculation_status: 'needs_review' },
    ]);
    const fixture = TestBed.createComponent(AccountingComponent);
    fixture.componentInstance.selectedYear.set(2026);
    fixture.componentInstance.selectedPeriod.set('08');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="status"]')?.textContent).toContain('2 Positionen prüfen');
  });
});
