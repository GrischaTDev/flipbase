export type AnalyticsTimeRange = '7d' | '30d' | '1y' | 'all';

export interface SourcePerformance {
  sourceId?: string;
  sourceName: string;
  purchasesCount: number;
  invested: number;
  revenue: number;
  profit: number | null;
  roi: number | null;
  avgHoldingDays: number;
}

export interface SupplierPerformance {
  supplierId?: string;
  supplierName: string;
  purchasesCount: number;
  avgRoi: number | null;
  defectRate: number;
}

export interface MysteryPackStats {
  purchaseId: string;
  title: string;
  totalCost: number;
  itemsCount: number;
  soldCount: number;
  openCount: number;
  revenue: number;
  realizedProfit: number | null;
  remainingStockValue: number;
}

export interface PalletStats {
  purchaseId: string;
  title: string;
  totalInvestment: number;
  itemsCount: number;
  soldCount: number;
  openCount: number;
  defectCount: number;
  defectRate: number;
  revenue: number;
  realizedProfit: number | null;
  remainingStockValue: number;
  isBreakEven: boolean;
  daysToBreakEven?: number;
}

export interface CategoryRank {
  category: string;
  itemsCount: number;
  soldCount: number;
  revenue: number;
  profit: number | null;
  avgRoi: number | null;
}

export interface PlatformPerformance {
  platform: string;
  platformLabel: string;
  salesCount: number;
  grossRevenue: number;
  platformFees: number;
  effectiveFeePercent: number;
  netProfit: number | null;
  profitMargin: number | null;
  avgHoldingDays: number | null;
}

export interface HoldingDurationBucket {
  label: string;
  count: number;
  percent: number;
  totalProfit: number | null;
  avgRoi: number | null;
  color: string;
}

export interface HoldingDurationAnalysis {
  avgOverallDays: number | null;
  fastestSaleDays: number | null;
  slowestSaleDays: number | null;
  capitalTurnoverRate: number | null;
  buckets: HoldingDurationBucket[];
}

export interface MonthlyCohortStats {
  monthKey: string;
  monthLabel: string;
  invested: number;
  realizedRevenue: number;
  realizedProfit: number | null;
  recoveryPercent: number;
  isProfitable: boolean | null;
  itemsCount: number;
  soldCount: number;
}

export interface DayHeatmap {
  dayName: string;
  dayIndex: number;
  morningCount: number;
  afternoonCount: number;
  eveningCount: number;
  nightCount: number;
  totalSales: number;
  totalRevenue: number;
}
