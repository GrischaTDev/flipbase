import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AnalyticsService } from './analytics.service';
import { Purchase, Sale, InventoryItem } from '../../../core/models/flipbase.models';

describe('Analytics & Break-Even Engine (Phase 5)', () => {
  let analyticsService: AnalyticsService;

  beforeEach(() => {
    analyticsService = new AnalyticsService();
  });

  it('begrenzt sieben Kalendertage über den Monatswechsel einschließlich heute', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 3, 2, 12));
      const sales = ['2026-03-26', '2026-03-27', '2026-04-02', '2026-04-03'].map(
        (sale_date) => ({ sale_date }) as Sale,
      );
      expect(analyticsService.filterSalesByTimeRange(sales, '7d')).toEqual(sales.slice(1, 3));
    } finally {
      vi.useRealTimers();
    }
  });
  it('should calculate sell-through rate accurately', () => {
    const rate = analyticsService.calculateSellThroughRate(50, 35);
    expect(rate).toBe(70.0);
    expect(analyticsService.calculateSellThroughRate(0, 0)).toBe(0);
  });

  it('should calculate platform profitability and fee ratios', () => {
    const sampleSales: Sale[] = [
      {
        inventory_item_id: 'item-test',
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        id: 's-1',
        workspace_id: 'ws-1',
        platform: 'ebay',
        sale_price: 100.0,
        platform_fee: 12.0,
        net_profit: 40.0,
        holding_duration_days: 10,
        sale_date: '2026-08-01',
        created_at: '2026-08-01',
      },
      {
        inventory_item_id: 'item-test',
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        id: 's-2',
        workspace_id: 'ws-1',
        platform: 'kleinanzeigen',
        sale_price: 100.0,
        platform_fee: 0.0,
        net_profit: 60.0,
        holding_duration_days: 5,
        sale_date: '2026-08-02',
        created_at: '2026-08-02',
      },
    ];

    const platforms = analyticsService.computePlatformPerformance(sampleSales);
    expect(platforms.length).toBe(2);

    const ebay = platforms.find((p) => p.platform === 'ebay');
    expect(ebay?.effectiveFeePercent).toBe(12.0);
    expect(ebay?.netProfit).toBe(40.0);

    const ka = platforms.find((p) => p.platform === 'kleinanzeigen');
    expect(ka?.effectiveFeePercent).toBe(0.0);
    expect(ka?.netProfit).toBe(60.0);
  });

  it('should calculate holding duration velocity buckets and turnover rate', () => {
    const sampleSales: Sale[] = [
      {
        inventory_item_id: 'item-test',
        platform_fee: 0,
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        id: 's-1',
        workspace_id: 'ws-1',
        platform: 'ebay',
        sale_price: 100.0,
        holding_duration_days: 3, // fast
        net_profit: 30.0,
        roi: 50.0,
        sale_date: '2026-08-01',
        created_at: '2026-08-01',
      },
      {
        inventory_item_id: 'item-test',
        platform_fee: 0,
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        id: 's-2',
        workspace_id: 'ws-1',
        platform: 'ebay',
        sale_price: 100.0,
        holding_duration_days: 20, // normal
        net_profit: 25.0,
        roi: 40.0,
        sale_date: '2026-08-02',
        created_at: '2026-08-02',
      },
    ];

    const analysis = analyticsService.computeHoldingDurationAnalysis(sampleSales);
    expect(analysis.avgOverallDays).toBe(11.5);
    const sameDay = analyticsService.computeHoldingDurationAnalysis([
      { holding_duration_days: 0 } as Sale,
      {} as Sale,
    ]);
    expect(sameDay.avgOverallDays).toBe(0);
    expect(sameDay.fastestSaleDays).toBe(0);
    expect(sameDay.capitalTurnoverRate).toBeNull();
    expect(sameDay.buckets[0].count).toBe(1);
    expect(analyticsService.computeHoldingDurationAnalysis([{} as Sale]).avgOverallDays).toBeNull();
    expect(analysis.fastestSaleDays).toBe(3);
    expect(analysis.capitalTurnoverRate).toBeGreaterThan(10);
    expect(analysis.buckets.length).toBe(4);
    expect(analysis.buckets[0].count).toBe(1); // < 7 days
    expect(analysis.buckets[1].count).toBe(1); // 7 - 30 days
  });

  it('should calculate monthly cohort recovery rate', () => {
    const purchases: Purchase[] = [
      {
        id: 'p-1',
        workspace_id: 'ws-1',
        type: 'single',
        title: 'Kauf Januar',
        purchase_date: '2026-01-10',
        purchase_price: 200.0,
        total_purchase_cost: 200.0,
        cost_allocation_mode: 'even',
        created_at: '2026-01-10',
      },
    ];

    const sales: Sale[] = [
      {
        inventory_item_id: 'item-test',
        platform: 'ebay',
        platform_fee: 0,
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        id: 's-1',
        workspace_id: 'ws-1',
        sale_date: '2026-01-20',
        sale_price: 300.0,
        net_profit: 100.0,
        created_at: '2026-01-20',
      },
    ];

    const cohorts = analyticsService.computeMonthlyCohorts(purchases, sales);
    expect(cohorts.length).toBe(1);
    expect(cohorts[0].recoveryPercent).toBe(150.0);
    expect(cohorts[0].isProfitable).toBe(true);
  });

  it('schliesst unbekannte Draft-Preise aus Kostenanalysen aus, behält aber echte Nullpreise', () => {
    const base: Purchase = {
      id: 'unknown',
      workspace_id: 'ws-1',
      type: 'pallet',
      title: 'Noch unbepreist',
      purchase_date: '2026-08-31',
      purchase_price: null,
      total_purchase_cost: null,
      cost_allocation_mode: 'even',
    };
    const free: Purchase = {
      ...base,
      id: 'free',
      title: 'Kostenlos',
      purchase_price: 0,
      total_purchase_cost: 0,
    };

    const pallets = analyticsService.computePalletStats([base, free], [], []);
    const sources = analyticsService.computeSourcePerformance([base, free], []);
    const cohorts = analyticsService.computeMonthlyCohorts([base, free], []);

    expect(pallets.map((entry) => entry.purchaseId)).toEqual(['free']);
    expect(pallets[0].totalInvestment).toBe(0);
    expect(sources).toMatchObject([{ purchasesCount: 1, invested: 0 }]);
    expect(cohorts).toMatchObject([{ itemsCount: 1, invested: 0 }]);
  });

  it('should calculate Pallet Break-Even Status and Days to Break-Even (Chapter 30)', () => {
    const mockPurchase: Purchase = {
      id: 'pallet-1',
      workspace_id: 'ws-1',
      type: 'pallet',
      title: 'Amazon Retouren Palette A3',
      purchase_date: '2026-08-01',
      purchase_price: 1500.0,
      total_purchase_cost: 1700.0,
      cost_allocation_mode: 'even',
      items_count: 50,
      created_at: '2026-08-01T10:00:00Z',
      updated_at: '2026-08-01T10:00:00Z',
    };

    const mockItems: InventoryItem[] = [
      {
        id: 'item-1',
        workspace_id: 'ws-1',
        purchase_id: 'pallet-1',
        title: 'Artikel 1',
        condition: 'used',
        status: 'sold',
        allocated_purchase_cost: 34.0,
        created_at: '2026-08-01T10:00:00Z',
        updated_at: '2026-08-01T10:00:00Z',
      },
      {
        id: 'item-2',
        workspace_id: 'ws-1',
        purchase_id: 'pallet-1',
        title: 'Artikel 2',
        condition: 'defective',
        status: 'defective',
        allocated_purchase_cost: 34.0,
        created_at: '2026-08-01T10:00:00Z',
        updated_at: '2026-08-01T10:00:00Z',
      },
    ];

    const salesAfterBreakEven: Sale[] = [
      {
        id: 'sale-1',
        workspace_id: 'ws-1',
        inventory_item_id: 'item-1',
        platform: 'ebay',
        sale_price: 1200.0,
        sale_date: '2026-08-10',
        platform_fee: 0,
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        created_at: '2026-08-10T12:00:00Z',
        inventory_item: mockItems[0],
      },
      {
        id: 'sale-2',
        workspace_id: 'ws-1',
        inventory_item_id: 'item-1',
        platform: 'kleinanzeigen',
        sale_price: 650.0,
        sale_date: '2026-08-15',
        platform_fee: 0,
        shipping_cost: 0,
        packaging_cost: 0,
        other_costs: 0,
        created_at: '2026-08-15T12:00:00Z',
        inventory_item: mockItems[0],
      },
    ];

    const statsAfter = analyticsService.computePalletStats(
      [mockPurchase],
      mockItems,
      salesAfterBreakEven,
    );
    expect(statsAfter[0].isBreakEven).toBe(true);
    expect(statsAfter[0].daysToBreakEven).toBe(14);
  });
});

describe('Auswertungen mit offenen Einzelkosten', () => {
  it('erhält Umsatz, aber keine erfundenen Gewinne in gemischten Gruppen', () => {
    const analytics = new AnalyticsService();
    const base: Sale = {
      id: 'known',
      workspace_id: 'ws',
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
    const sales = [base, { ...base, id: 'unknown', net_profit: null, roi: null }];
    expect(analytics.computePlatformPerformance(sales)[0]).toMatchObject({
      grossRevenue: 160,
      netProfit: null,
      profitMargin: null,
    });
    expect(analytics.computeSourcePerformance([], sales)[0]).toMatchObject({
      revenue: 160,
      profit: null,
      roi: null,
    });
    expect(analytics.computeCategoryRankings([], sales)[0]).toMatchObject({
      revenue: 160,
      profit: null,
      avgRoi: null,
    });
    expect(analytics.computeMonthlyCohorts([], sales)[0]).toMatchObject({
      realizedRevenue: 160,
      realizedProfit: null,
      isProfitable: null,
    });
    expect(
      analytics.computePlatformPerformance([{ ...base, sale_price: 0, net_profit: null }])[0]
        .profitMargin,
    ).toBeNull();
    expect(analytics.computeHoldingDurationAnalysis(sales).buckets[0]).toMatchObject({
      count: 2,
      totalProfit: null,
      avgRoi: null,
    });
  });
});
