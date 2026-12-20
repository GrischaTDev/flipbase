import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { Expense } from '../../../core/models/expense.models';
import {
  DashboardRange,
  InventoryItem,
  Purchase,
  Sale,
} from '../../../core/models/flipbase.models';
import { DashboardReportService } from './dashboard-report.service';

const now = new Date(2026, 7, 28);

const receipt: Purchase = {
  id: 'purchase-1',
  workspace_id: 'workspace-1',
  type: 'lot',
  title: 'Fünf LED-Lampen',
  purchase_date: '2026-08-26',
  purchase_price: 24.95,
  entry_status: 'finalized',
  cost_allocation_mode: 'even',
  total_purchase_cost: 24.95,
};

const sale: Sale = {
  id: 'sale-1',
  workspace_id: 'workspace-1',
  platform: 'ebay',
  sale_price: 19.98,
  sale_price_total: 19.98,
  sale_date: '2026-08-27',
  platform_fee: 1,
  shipping_cost: 0,
  packaging_cost: 0,
  other_costs: 0,
  lines: [
    {
      id: 'line-1',
      inventory_item: {
        id: 'item-1',
        workspace_id: 'workspace-1',
        title: 'LED-Lampe',
        status: 'sold',
        condition: 'new',
        allocated_purchase_cost: 9.98,
        purchase: { ...receipt, entry_status: 'finalized' },
      },
      sale_id: 'sale-1',
      catalog_product_id: 'lamp-1',
      title_snapshot: 'LED-Lampe',
      quantity: 2,
      unit_sale_price: 9.99,
      line_total: 19.98,
      cost_of_goods_sold: 9.98,
      tax_mode: 'diff_25a',
    },
  ],
};

/** Verkauf ohne Positionen und ohne Artikel: Kosten sind nicht nachvollziehbar. */
const saleWithoutCostBasis: Sale = {
  ...sale,
  id: 'sale-without-cost-basis',
  lines: [],
  has_persisted_lines: false,
  inventory_item: undefined,
};

function createService(): DashboardReportService {
  return Object.create(DashboardReportService.prototype) as DashboardReportService;
}

function report(
  range: DashboardRange,
  records: {
    purchases?: Purchase[];
    sales?: Sale[];
    inventoryItems?: InventoryItem[];
    expenses?: Expense[];
  },
  at = now,
  platform = 'all',
) {
  return createService().createReportForRecords(
    range,
    platform,
    {
      purchases: records.purchases ?? [],
      sales: records.sales ?? [],
      inventoryItems: records.inventoryItems ?? [],
      stockLots: [],
      expenses: records.expenses ?? [],
    },
    at,
  );
}

function saleOn(id: string, date: string, revenue: number): Sale {
  return {
    ...sale,
    id,
    sale_date: date,
    sale_price: revenue,
    sale_price_total: revenue,
    lines: [{ ...sale.lines![0], id: `${id}-line`, sale_id: id, line_total: revenue }],
  };
}

describe('DashboardReportService', () => {
  it('erhält nach zwei Entnahmen den exakten Restwert des korrigierten 100-Euro-Loses', () => {
    const result = createService().createReportForRecords(
      'last_7_days',
      'all',
      {
        purchases: [{ ...receipt, entry_status: 'finalized', purchase_price: 100 }],
        inventoryItems: [],
        stockLots: [
          {
            id: 'lot-1',
            workspace_id: 'workspace-1',
            purchase_id: receipt.id,
            purchase_line_id: 'purchase-line-1',
            catalog_product_id: 'lamp-1',
            received_quantity: 6,
            remaining_quantity: 4,
            unit_cost: 16.666667,
            received_at: '2026-08-26',
          },
        ],
        sales: [
          {
            ...sale,
            lot_allocations: [
              {
                id: 'allocation-1',
                workspace_id: 'workspace-1',
                sale_line_id: 'line-1',
                stock_lot_id: 'lot-1',
                quantity: 2,
                unit_cost: 16.67,
                allocated_cost: 33.34,
                active_allocated_cost: 33.34,
              },
            ],
          },
        ],
      },
      now,
    );
    expect(result.inventoryCostValue).toBe(66.66);
    expect(result.inventoryItemsWithoutCost).toBe(0);
  });

  it('trennt Einkaufskosten, Verkaufskosten und Gewinn', () => {
    const result = report('last_7_days', { purchases: [receipt], sales: [sale] });

    expect(result.purchaseSpend).toBe(24.95);
    expect(result.sellingCosts).toBe(1);
    expect(result.totalExpenses).toBe(25.95);
    expect(result.purchasesIncluded).toBe(true);
    expect(result.revenue).toBe(19.98);
    // 19,98 € Umsatz - 9,98 € Wareneinsatz - 1,00 € Plattformgebühr.
    expect(result.grossProfit).toBe(9);
    expect(result.rows[0]).toMatchObject({ quantity: 2, costOfGoodsSold: 9.98, profit: 9 });
  });

  it('zählt nur bezahlte Betriebsausgaben nach Zahlungsdatum, ohne Gewinn oder Marge zu ändern', () => {
    const paid: Expense = {
      id: 'expense-paid',
      workspace_id: 'workspace-1',
      category_id: 'category-1',
      recurring_rule_id: null,
      occurrence_date: null,
      title: 'Server',
      vendor_name: 'Netcup',
      quantity: 1,
      gross_amount: 15,
      vat_rate: 19,
      expense_date: '2026-08-20',
      due_date: null,
      status: 'paid',
      payment_date: '2026-08-27',
      notes: null,
      deleted_at: null,
      created_at: '2026-08-20T00:00:00Z',
      created_by: 'user-1',
      updated_at: '2026-08-27T00:00:00Z',
    };
    const open: Expense = {
      ...paid,
      id: 'expense-open',
      gross_amount: 20,
      status: 'open',
      payment_date: null,
    };
    const paidOutside: Expense = {
      ...paid,
      id: 'expense-outside',
      gross_amount: 30,
      payment_date: '2026-08-01',
    };

    const withoutOperating = report('last_7_days', { purchases: [receipt], sales: [sale] });
    const result = report('last_7_days', {
      purchases: [receipt],
      sales: [sale],
      expenses: [paid, open, paidOutside],
    });

    expect(result.operatingExpenseSpend).toBe(15);
    expect(result.totalExpenses).toBe(40.95);
    expect(result.points.find((point) => point.date === '2026-08-26')).toMatchObject({
      revenue: 0,
      totalExpenses: 24.95,
    });
    expect(result.points.find((point) => point.date === '2026-08-27')).toMatchObject({
      revenue: 19.98,
      operatingExpenseSpend: 15,
      totalExpenses: 16,
    });
    expect(result.points[0]).not.toHaveProperty('cashflow');
    expect(result.grossProfit).toBe(withoutOperating.grossProfit);
    expect(result.averageMarginPercent).toBe(withoutOperating.averageMarginPercent);
  });

  it('zählt eine August-Rechnung erst mit ihrer September-Zahlung zu den Betriebsausgaben', () => {
    const paidInSeptember: Expense = {
      id: 'expense-paid-september',
      workspace_id: 'workspace-1',
      category_id: 'category-1',
      recurring_rule_id: null,
      occurrence_date: null,
      title: 'Versandkartons',
      vendor_name: null,
      quantity: 2,
      gross_amount: 23.8,
      vat_rate: 19,
      expense_date: '2026-08-31',
      due_date: null,
      status: 'paid',
      payment_date: '2026-09-02',
      notes: null,
      deleted_at: null,
      created_at: '2026-08-31T00:00:00Z',
      created_by: 'user-1',
      updated_at: '2026-09-02T00:00:00Z',
    };
    const result = report(
      'month',
      {
        expenses: [
          paidInSeptember,
          {
            ...paidInSeptember,
            id: 'expense-open-october',
            title: 'Oktoberrechnung',
            status: 'open',
            payment_date: null,
            expense_date: '2026-10-01',
          },
          {
            ...paidInSeptember,
            id: 'expense-deleted',
            title: 'Gelöschte Ausgabe',
            gross_amount: 9,
            deleted_at: '2026-09-03T00:00:00Z',
          },
        ],
      },
      new Date(2026, 8, 19),
    );

    expect(result.operatingExpenseSpend).toBe(23.8);
    expect(result.totalExpenses).toBe(23.8);
    expect(result.grossProfit).toBe(0);
    expect(result.averageMarginPercent).toBeNull();
  });

  it('zählt bei Plattformfilter nur die Verkaufskosten dieser Plattform zu den Ausgaben', () => {
    const vintedSale: Sale = { ...sale, id: 'sale-vinted', platform: 'vinted', platform_fee: 2 };
    const result = report(
      'last_7_days',
      { purchases: [receipt], sales: [sale, vintedSale] },
      now,
      'vinted',
    );

    expect(result.purchasesIncluded).toBe(false);
    expect(result.purchaseSpend).toBe(0);
    expect(result.sellingCosts).toBe(2);
    expect(result.totalExpenses).toBe(2);
    expect(result.points.find((point) => point.date === '2026-08-27')).toMatchObject({
      revenue: 19.98,
      totalExpenses: null,
    });
    expect(result.openCosts).toEqual([]);
  });

  it('zählt Käufer-Versand bei persistierten Positionen zum Umsatz und Gewinn', () => {
    const saleWithShippingRevenue: Sale = {
      ...sale,
      sale_price: 42.98,
      sale_price_total: 42.98,
      shipping_revenue: 2.99,
      shipping_cost: 5.19,
      platform_fee: 7.7,
      lines: [
        { ...sale.lines![0], line_total: 39.99, unit_sale_price: 19.995, cost_of_goods_sold: 10 },
      ],
    };

    const result = report('last_7_days', { sales: [saleWithShippingRevenue] });

    expect(result.revenue).toBe(42.98);
    expect(result.grossProfit).toBe(20.09);
    expect(result.averageMarginPercent).toBe(46.74);
    expect(result.soldItems).toBe(2);
    expect(result.rows[0]).toMatchObject({
      revenue: 42.98,
      costOfGoodsSold: 10,
      sellingCosts: 12.89,
      resultAfterDirectCosts: 20.09,
      marginPercent: 46.74,
    });
    expect(result.points.find((point) => point.date === '2026-08-27')).toMatchObject({
      revenue: 42.98,
      costOfGoodsSold: 10,
      sellingCosts: 12.89,
      resultAfterDirectCosts: 20.09,
    });
  });

  it('gewichtet die Dashboard-Marge nach Umsatz statt kleine und große Verkäufe gleich zu behandeln', () => {
    const smallSale: Sale = {
      ...sale,
      id: 'sale-small',
      sale_price: 20,
      sale_price_total: 20,
      platform_fee: 0,
      lines: [
        {
          ...sale.lines![0],
          id: 'line-small',
          sale_id: 'sale-small',
          quantity: 1,
          unit_sale_price: 20,
          line_total: 20,
          cost_of_goods_sold: 10,
        },
      ],
    };
    const largeSale: Sale = {
      ...sale,
      id: 'sale-large',
      sale_price: 100,
      sale_price_total: 100,
      platform_fee: 0,
      lines: [
        {
          ...sale.lines![0],
          id: 'line-large',
          sale_id: 'sale-large',
          quantity: 1,
          unit_sale_price: 100,
          line_total: 100,
          cost_of_goods_sold: 90,
        },
      ],
    };

    const result = report('last_7_days', { sales: [smallSale, largeSale] });

    expect(result.revenue).toBe(120);
    expect(result.grossProfit).toBe(20);
    expect(result.averageMarginPercent).toBe(16.67);
  });

  it('lässt Gewinn und Marge bei teilweise offenen Kosten offen und weist den Umsatz getrennt aus', () => {
    const result = report('last_7_days', { sales: [sale, saleWithoutCostBasis] });

    expect(result.rows.find((row) => row.saleId === saleWithoutCostBasis.id)).toMatchObject({
      costOfGoodsSold: null,
      resultAfterDirectCosts: null,
      marginPercent: null,
    });
    expect(result.revenue).toBe(39.96);
    expect(result.grossProfit).toBeNull();
    expect(result.revenueWithoutCost).toBe(19.98);
    expect(result.salesWithoutCostCount).toBe(1);
    expect(result.averageMarginPercent).toBeNull();
    expect(result.salesWithoutPurchase).toBe(1);
    // Das Diagramm zeigt weiterhin keinen erfundenen Tageswert.
    expect(result.points.find((point) => point.date === '2026-08-27')).toMatchObject({
      costOfGoodsSold: null,
      resultAfterDirectCosts: null,
      realizedProfit: null,
    });
  });

  it('lässt die Marge leer, wenn kein Verkauf bekannte Kosten hat', () => {
    const result = report('last_7_days', { sales: [saleWithoutCostBasis] });

    expect(result.grossProfit).toBeNull();
    expect(result.averageMarginPercent).toBeNull();
  });

  it('schließt auch bepreiste Entwürfe aus den Ausgaben aus und meldet fehlende Preise als offen', () => {
    const result = report('last_7_days', {
      purchases: [
        receipt,
        {
          ...receipt,
          id: 'purchase-unknown',
          title: 'Flohmarkt ohne Preis',
          purchase_price: null,
          total_purchase_cost: null,
          shipping_cost: 5,
          other_costs: 7,
        },
        {
          ...receipt,
          id: 'purchase-free',
          purchase_price: 0,
          total_purchase_cost: null,
          shipping_cost: 2,
          other_costs: 0,
        },
        {
          ...receipt,
          id: 'purchase-priced-draft',
          entry_status: 'draft',
          purchase_price: 10,
          total_purchase_cost: null,
          shipping_cost: 1,
          other_costs: 2,
          costs: [{ type: 'travel', amount: 3 }],
        },
      ],
    });

    expect(result.purchaseSpend).toBe(26.95);
    expect(result.purchaseCount).toBe(2);
    expect(result.totalExpenses).toBe(26.95);
    expect(result.points.find((point) => point.date === '2026-08-26')?.expenses).toBe(26.95);
    expect(result.openCosts).toEqual([
      {
        purchaseId: 'purchase-unknown',
        title: 'Flohmarkt ohne Preis',
        recordNumber: null,
        reason: 'price_missing',
        affectedSales: 0,
        affectedInventory: 0,
      },
    ]);
  });

  it.each(['month', 'year'] as const)(
    'lässt einen August-Entwurf in der %s-Ansicht aus der Einkaufssumme',
    (range) => {
      const result = report(range, {
        purchases: [
          receipt,
          {
            ...receipt,
            id: 'purchase-draft',
            entry_status: 'draft',
            purchase_price: 92.98,
            total_purchase_cost: 92.98,
          },
        ],
      });

      expect(result.purchaseSpend).toBe(24.95);
      expect(result.purchaseCount).toBe(1);
      expect(result.totalExpenses).toBe(24.95);
      expect(result.points.reduce((sum, point) => sum + point.expenses, 0)).toBe(24.95);
    },
  );

  it.each([
    ['today', 1],
    ['last_7_days', 7],
    ['month', 31],
    ['year', 12],
  ] as const)('liefert für %s die passende Punktzahl', (range, expectedPoints) => {
    const result = report(range, { purchases: [receipt], sales: [sale] });

    expect(result.points).toHaveLength(expectedPoints);
    if (range === 'today') {
      expect(result.rows).toEqual([]);
      expect(result.revenue).toBe(0);
    } else {
      expect(result.rows).toHaveLength(1);
      expect(result.revenue).toBe(19.98);
    }
  });

  it.each([
    [new Date(2026, 0, 1), 31, '2026-01-31'],
    [new Date(2026, 1, 4), 28, '2026-02-28'],
    [new Date(2028, 1, 4), 29, '2028-02-29'],
    [new Date(2026, 8, 17), 30, '2026-09-30'],
    [new Date(2026, 11, 31), 31, '2026-12-31'],
  ] as const)('zeigt am %s den vollständigen Kalendermonat', (date, count, lastDate) => {
    const result = report('month', {}, date);
    expect(result.points).toHaveLength(count);
    expect(result.points[0].date).toBe(`${lastDate.slice(0, 7)}-01`);
    expect(result.points.at(-1)?.date).toBe(lastDate);
  });

  it.each([new Date(2026, 0, 1), new Date(2026, 8, 17), new Date(2026, 11, 31)])(
    'zeigt am %s alle zwölf Monate bis Dezember',
    (date) => {
      const result = report('year', {}, date);
      expect(result.points.map((point) => point.date)).toEqual(
        Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}-01`),
      );
    },
  );

  it.each(['month', 'year'] as const)(
    'erweitert in der %s-Ansicht nur die Achse und zählt keine zukünftigen Buchungen',
    (range) => {
      const futureDate = range === 'month' ? '2026-08-31' : '2026-12-20';
      const result = report(range, {
        purchases: [receipt, { ...receipt, id: 'future-purchase', purchase_date: futureDate }],
        sales: [sale, { ...sale, id: 'future-sale', sale_date: futureDate }],
      });
      expect(result.purchaseSpend).toBe(24.95);
      expect(result.revenue).toBe(19.98);
      expect(result.rows.map((row) => row.saleId)).toEqual([sale.id]);
      expect(result.points.reduce((sum, point) => sum + point.revenue, 0)).toBe(19.98);
      expect(result.points.at(-1)).toMatchObject({ revenue: 0, expenses: 0 });
    },
  );

  it('nimmt einen retournierten Verkauf nach seinem Retourendatum nicht mehr in Umsatz und Gewinn auf', () => {
    const result = report('last_7_days', {
      purchases: [receipt],
      sales: [{ ...sale, returned_at: '2026-08-28T10:00:00.000Z' }],
    });

    expect(result.purchaseSpend).toBe(24.95);
    expect(result.revenue).toBe(0);
    expect(result.grossProfit).toBe(0);
    expect(result.rows).toEqual([]);
  });

  it('zieht eine Teilgutschrift ohne Warenrückgabe finanziell von Umsatz und Gewinn ab', () => {
    const result = report('last_7_days', {
      sales: [{ ...sale, returned_at: '2026-08-28T10:00:00.000Z', refund_amount: 5 }],
    });

    expect(result.revenue).toBe(14.98);
    expect(result.grossProfit).toBe(4);
    expect(result.rows).toEqual([
      expect.objectContaining({ saleId: sale.id, revenue: 14.98, profit: 4 }),
    ]);
  });

  it('belässt den vollen Erlös im Vormonat vor einer späteren Rückgabe, auch ohne Einzelgutschrift', () => {
    const returned = {
      ...sale,
      returned_at: '2026-09-04T11:00:00Z',
      refund_amount: 19.98,
    };
    const at = new Date(2026, 8, 30);
    for (const refunds of [
      undefined,
      [{ id: 'full', return_date: '2026-09-04', refund_amount: 19.98, is_full_refund: true }],
    ]) {
      const sales = [{ ...returned, refunds }];
      expect(report('month', { sales }, at).comparison).toMatchObject({
        revenue: 19.98,
        grossProfit: 9,
        totalExpenses: 1,
        soldItems: 2,
      });
      expect(report('year', { sales }, at).rows).toHaveLength(0);
    }
  });

  it('berücksichtigt Teilgutschriften einzeln ab dem Buchungstag bis zur vollständigen Erstattung', () => {
    const credits = [
      { id: 'first', return_date: '2026-08-28', refund_amount: 2.45, is_full_refund: false },
      { id: 'second', return_date: '2026-09-02', refund_amount: 3.55, is_full_refund: false },
    ];
    const partial = { ...sale, returned_at: null, refund_amount: 6, refunds: credits };
    const at = new Date(2026, 8, 28);
    expect(report('month', { sales: [partial] }, at).comparison).toMatchObject({
      revenue: 17.53,
      grossProfit: 6.55,
    });
    const legacy = { ...partial, refunds: [credits[1]] };
    expect(report('month', { sales: [legacy] }, at).comparison.revenue).toBe(17.53);
    expect(report('year', { sales: [partial] }, at)).toMatchObject({
      revenue: 13.98,
      grossProfit: 3,
    });
    const full = {
      ...partial,
      returned_at: '2026-09-16T08:00:00Z',
      refund_amount: 19.98,
      refunds: [
        ...credits,
        { id: 'last', return_date: '2026-09-16', refund_amount: 13.98, is_full_refund: true },
      ],
    };
    expect(report('month', { sales: [full] }, at).comparison.revenue).toBe(17.53);
    expect(report('year', { sales: [full] }, at).revenue).toBe(0);
    expect(
      report('year', { sales: [{ ...partial, voided_at: '2026-08-27T18:00:00Z' }] }, at).rows,
    ).toEqual([]);
    expect(full.refund_amount).toBe(19.98);
  });

  it('aggregiert Tagesbuchungen im Jahresbericht in den passenden Monats-Bucket', () => {
    const result = report('year', {
      purchases: [receipt],
      sales: [
        sale,
        {
          ...sale,
          id: 'sale-2',
          sale_date: '2026-08-03',
          sale_price: 10,
          sale_price_total: 10,
          lines: [
            {
              ...sale.lines![0],
              id: 'line-2',
              sale_id: 'sale-2',
              quantity: 1,
              unit_sale_price: 10,
              line_total: 10,
              cost_of_goods_sold: 4,
            },
          ],
        },
      ],
    });

    const august = result.points.find((point) => point.date === '2026-08-01');
    expect(august).toMatchObject({ revenue: 29.98, expenses: 24.95, realizedProfit: 14 });
    expect(result.revenue).toBe(29.98);
    expect(result.purchaseSpend).toBe(24.95);
    expect(result.grossProfit).toBe(14);
  });
});

describe('Vergleich mit dem Zeitraum davor', () => {
  const september17 = new Date(2026, 8, 17);

  it.each([
    ['today', 'gestern', '2026-09-16', '2026-09-15'],
    ['last_7_days', '04.–10.09.', '2026-09-04', '2026-09-03'],
    ['month', '01.–17.08.', '2026-08-17', '2026-08-18'],
    ['year', '01.01.–17.09.2025', '2025-09-17', '2025-09-18'],
  ] as const)(
    'vergleicht %s mit %s und zählt nur Verkäufe innerhalb der Grenzen',
    (range, label, insideDate, outsideDate) => {
      const result = report(
        range,
        {
          sales: [
            saleOn('current', '2026-09-17', 50),
            saleOn('previous-inside', insideDate, 20),
            saleOn('previous-outside', outsideDate, 7),
          ],
        },
        september17,
      );

      expect(result.comparison.label).toBe(label);
      expect(result.comparison.revenue).toBe(20);
      expect(result.comparison.soldItems).toBe(2);
    },
  );

  it('endet bei einem kürzeren Vormonat am Monatsende', () => {
    const result = report(
      'month',
      { sales: [saleOn('february-end', '2026-02-28', 12)] },
      new Date(2026, 2, 31),
    );

    expect(result.comparison.label).toBe('01.–28.02.');
    expect(result.comparison.revenue).toBe(12);
  });

  it('macht aus dem 29.02. im Vorjahr den 28.02.', () => {
    const result = report(
      'year',
      { sales: [saleOn('last-year', '2027-02-28', 8)] },
      new Date(2028, 1, 29),
    );

    expect(result.comparison.label).toBe('01.01.–28.02.2027');
    expect(result.comparison.revenue).toBe(8);
  });

  it('rechnet Gewinn, Ausgaben und Marge des Vergleichszeitraums nach denselben Regeln', () => {
    const result = report(
      'last_7_days',
      {
        purchases: [
          { ...receipt, purchase_date: '2026-09-05' },
          {
            ...receipt,
            id: 'previous-draft',
            entry_status: 'draft',
            purchase_date: '2026-09-05',
            purchase_price: 92.98,
            total_purchase_cost: 92.98,
          },
        ],
        sales: [saleOn('previous', '2026-09-06', 19.98)],
      },
      september17,
    );

    expect(result.comparison).toEqual({
      label: '04.–10.09.',
      grossProfit: 9,
      revenue: 19.98,
      totalExpenses: 25.95,
      soldItems: 2,
      averageMarginPercent: 45.05,
    });
  });
});

describe('Offene Kosten', () => {
  function inStock(id: string, purchase: Purchase, allocated: number | null): InventoryItem {
    return {
      id,
      workspace_id: 'workspace-1',
      title: `Artikel ${id}`,
      status: 'ready',
      condition: 'used',
      purchase_id: purchase.id,
      allocated_purchase_cost: allocated,
    } as InventoryItem;
  }

  function soldFrom(id: string, item: InventoryItem): Sale {
    return {
      ...sale,
      id,
      lines: [
        {
          ...sale.lines![0],
          id: `${id}-line`,
          sale_id: id,
          inventory_item_id: item.id,
          inventory_item: { ...item, status: 'sold' },
          cost_of_goods_sold: null,
        },
      ],
    } as Sale;
  }

  it('ordnet Verkäufe und Bestand ohne Kosten ihrem Einkauf mit Grund zu und sortiert nach Umfang', () => {
    const draft: Purchase = {
      ...receipt,
      id: 'purchase-draft',
      title: 'Kiste vom Flohmarkt',
      record_number: 'EK-0007',
      entry_status: 'draft',
      purchase_date: '2026-06-01',
    };
    const finalized: Purchase = {
      ...receipt,
      id: 'purchase-finalized',
      title: 'Paket ohne Verteilung',
      entry_status: 'finalized',
      purchase_date: '2026-06-02',
    };
    const draftItem = inStock('draft-item', draft, 5);
    const unallocatedItem = inStock('unallocated-item', finalized, null);

    const result = report('last_7_days', {
      purchases: [draft, finalized],
      sales: [soldFrom('draft-sale-1', draftItem), soldFrom('draft-sale-2', draftItem)],
      inventoryItems: [draftItem, unallocatedItem, inStock('known-item', finalized, 3)],
    });

    expect(result.openCosts).toEqual([
      {
        purchaseId: 'purchase-draft',
        title: 'Kiste vom Flohmarkt',
        recordNumber: 'EK-0007',
        reason: 'not_finalized',
        affectedSales: 2,
        affectedInventory: 1,
      },
      {
        purchaseId: 'purchase-finalized',
        title: 'Paket ohne Verteilung',
        recordNumber: null,
        reason: 'cost_not_allocated',
        affectedSales: 0,
        affectedInventory: 1,
      },
    ]);
    expect(result.salesWithoutCostCount).toBe(2);
    expect(result.salesWithoutPurchase).toBe(0);
    expect(result.inventoryItemsWithoutCost).toBe(2);
    expect(result.inventoryCostValue).toBe(3);
  });

  it('meldet einen gemischten Paketverkauf und den restlichen Paketinhalt am abgeschlossenen Einkauf', () => {
    const content = {
      ...sale.lines![0].inventory_item!,
      id: 'content',
      purchase_id: receipt.id,
      source_package_line_id: 'package',
      allocated_purchase_cost: null,
      status: 'ready' as const,
    };
    const unknownSale = {
      ...sale,
      id: 'unknown',
      lines: [{ ...sale.lines![0], inventory_item: content, cost_of_goods_sold: null }],
    };
    const result = report('last_7_days', {
      purchases: [
        { ...receipt, entry_status: 'finalized', purchase_price: 100, total_purchase_cost: 100 },
      ],
      sales: [sale, unknownSale],
      inventoryItems: [content],
    });

    expect(result.purchaseSpend).toBe(100);
    expect(result.revenue).toBe(39.96);
    expect(result.grossProfit).toBeNull();
    expect(result.revenueWithoutCost).toBe(19.98);
    expect(result.averageMarginPercent).toBeNull();
    expect(result.inventoryCostValue).toBe(0);
    expect(result.inventoryItemsWithoutCost).toBe(1);
    expect(result.openCosts).toEqual([
      expect.objectContaining({
        purchaseId: receipt.id,
        reason: 'cost_not_allocated',
        affectedSales: 1,
        affectedInventory: 1,
      }),
    ]);
    expect(result.points.find((point) => point.date === '2026-08-27')).toMatchObject({
      costOfGoodsSold: null,
      resultAfterDirectCosts: null,
    });
  });
});

it('vergleicht nur vergangene Tage, zählt Verkäufe und lässt fehlende Kosten offen', () => {
  const records = {
    purchases: [],
    sales: [
      sale,
      saleOn('before', '2026-07-27', 22),
      { ...saleWithoutCostBasis, sale_date: '2026-08-28' },
    ],
    inventoryItems: [],
    stockLots: [],
    expenses: [],
  };
  const trend = createService().createReportForRecords('month', 'all', records, now, true).trend!;
  expect(trend.current).toHaveLength(28);
  expect(trend.current[26]).toMatchObject({
    revenue: 19.98,
    sales: 1,
    'gross-profit': 9,
    margin: 45.05,
  });
  expect(trend.current[27]).toMatchObject({ sales: 1, 'gross-profit': null, margin: null });
  expect(trend.previous[26]).toMatchObject({ revenue: 22, sales: 1 });
  expect(
    createService().createReportForRecords('month', 'vinted', records, now, true).trend!.current[26]
      .sales,
  ).toBe(0);
});
