import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { DashboardRange, Purchase, Sale } from '../../../core/models/flipbase.models';
import {
  type DashboardRecords,
  dashboardOverviewFromRecords,
} from '../testing/dashboard-overview-from-records';
import { createDashboardReport } from './dashboard-report';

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

function report(range: DashboardRange, records: DashboardRecords, at = now, platform = 'all') {
  const request = { range, platform, today: at };
  const data = dashboardOverviewFromRecords(request, records);
  return { ...createDashboardReport(request, data), rows: data.rows };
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

describe('Bericht der Übersicht', () => {
  it('zieht Wareneinsatz und Verkaufskosten vom Umsatz ab', () => {
    const result = report('last_7_days', { purchases: [receipt], sales: [sale] });

    expect(result.revenue).toBe(19.98);
    // 19,98 € Umsatz - 9,98 € Wareneinsatz - 1,00 € Plattformgebühr.
    expect(result.grossProfit).toBe(9);
    expect(result.rows[0]).toMatchObject({ revenue: 19.98, resultAfterDirectCosts: 9 });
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
    expect(result.rows[0]).toMatchObject({ revenue: 42.98, resultAfterDirectCosts: 20.09 });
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
      resultAfterDirectCosts: null,
    });
    expect(result.revenue).toBe(39.96);
    expect(result.grossProfit).toBeNull();
    expect(result.salesWithoutCostCount).toBe(1);
    expect(result.averageMarginPercent).toBeNull();
  });

  it('lässt die Marge leer, wenn kein Verkauf bekannte Kosten hat', () => {
    const result = report('last_7_days', { sales: [saleWithoutCostBasis] });

    expect(result.grossProfit).toBeNull();
    expect(result.averageMarginPercent).toBeNull();
  });

  it.each([
    ['today', 1],
    ['last_7_days', 7],
    ['month', 28],
    ['year', 8],
  ] as const)('liefert für %s die passende Punktzahl', (range, expectedPoints) => {
    const result = report(range, { purchases: [receipt], sales: [sale] });

    expect(result.trend.current).toHaveLength(expectedPoints);
    expect(result.salesCount).toBe(range === 'today' ? 0 : 1);
    expect(result.revenue).toBe(range === 'today' ? 0 : 19.98);
  });

  it.each(['month', 'year'] as const)(
    'zählt in der %s-Ansicht keine zukünftigen Buchungen',
    (range) => {
      const futureDate = range === 'month' ? '2026-08-31' : '2026-12-20';
      const result = report(range, {
        sales: [sale, { ...sale, id: 'future-sale', sale_date: futureDate }],
      });
      expect(result.revenue).toBe(19.98);
      expect(result.rows.map((row) => row.saleId)).toEqual([sale.id]);
      expect(result.trend.current.reduce((sum, point) => sum + point.revenue, 0)).toBe(19.98);
    },
  );

  it('nimmt einen retournierten Verkauf nach seinem Retourendatum nicht mehr in Umsatz und Gewinn auf', () => {
    const result = report('last_7_days', {
      purchases: [receipt],
      sales: [{ ...sale, returned_at: '2026-08-28T10:00:00.000Z' }],
    });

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
      expect.objectContaining({ saleId: sale.id, revenue: 14.98, resultAfterDirectCosts: 4 }),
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

    expect(result.trend.current.at(-1)).toMatchObject({ revenue: 29.98, 'gross-profit': 14 });
    expect(result.revenue).toBe(29.98);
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
      expect(result.trend.previous.reduce((sum, point) => sum + point.sales, 0)).toBe(1);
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

  it('rechnet Gewinn und Marge des Vergleichszeitraums nach denselben Regeln', () => {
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
      averageMarginPercent: 45.05,
    });
  });
});

it('vergleicht nur vergangene Tage, zählt Verkäufe und lässt fehlende Kosten offen', () => {
  const records = {
    sales: [
      sale,
      saleOn('before', '2026-07-27', 22),
      { ...saleWithoutCostBasis, sale_date: '2026-08-28' },
    ],
  };
  const { trend } = report('month', records);
  expect(trend.current).toHaveLength(28);
  expect(trend.current[26]).toMatchObject({
    revenue: 19.98,
    sales: 1,
    'gross-profit': 9,
    margin: 45.05,
  });
  expect(trend.current[27]).toMatchObject({ sales: 1, 'gross-profit': null, margin: null });
  expect(trend.previous[26]).toMatchObject({ revenue: 22, sales: 1 });
  expect(report('month', records, now, 'vinted').trend.current[26].sales).toBe(0);
});
