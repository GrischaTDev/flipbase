import { describe, expect, it } from 'vitest';
import { chartPaletteForTest } from '../../../../test-support/theme-colors.fixture';
import type { DashboardTimePoint } from '../../../core/models/flipbase.models';
import {
  buildRevenueSeries,
  createRevenueChartConfiguration,
  formatChartAmount,
} from './revenue-chart.config';

const points: readonly DashboardTimePoint[] = [
  {
    date: '2026-08-27',
    label: '27.08.',
    revenue: 19.98,
    costOfGoodsSold: 35,
    sellingCosts: 1,
    resultAfterDirectCosts: -16.02,
    expenses: 24.95,
    operatingExpenseSpend: 0,
    totalExpenses: 25.95,
    realizedProfit: -16.02,
  },
  {
    date: '2026-08-28',
    label: '28.08.',
    revenue: 0,
    costOfGoodsSold: null,
    sellingCosts: 5,
    resultAfterDirectCosts: null,
    expenses: 0,
    operatingExpenseSpend: 0,
    totalExpenses: null,
    realizedProfit: null,
  },
];

describe('Revenue-Chart-Konfiguration', () => {
  it('zeigt Umsatz, Gesamtausgaben und verkaufsbezogenen Gewinn ohne unbekannte Werte als null zu tarnen', () => {
    expect(buildRevenueSeries(points)).toEqual([
      { name: 'Umsatz', data: [19.98, 0] },
      { name: 'Ausgaben gesamt', data: [25.95, null] },
      { name: 'Gewinn', data: [-16.02, null] },
    ]);
    expect(
      createRevenueChartConfiguration(points, chartPaletteForTest('light'), false).xaxis.categories,
    ).toEqual(['27.08.', '28.08.']);
  });
  it('verändert die Eingabeliste nicht und behält ihre Reihenfolge', () => {
    const immutable = Object.freeze(
      [...points].reverse().map((point) => Object.freeze({ ...point })),
    );
    const before = structuredClone(immutable);
    expect(buildRevenueSeries(immutable)[0].data).toEqual([0, 19.98]);
    expect(immutable).toEqual(before);
  });
  it('zeigt keine Zahlen an den Säulen und erhält negative sowie unbekannte Werte', () => {
    const options = createRevenueChartConfiguration(points, chartPaletteForTest('light'), false);
    expect(options.chart.type).toBe('bar');
    expect(options.plotOptions.bar).toMatchObject({
      borderRadius: 3,
      borderRadiusApplication: 'end',
      columnWidth: '64%',
      horizontal: false,
    });
    expect(options.stroke.width).toBe(0);
    expect(options.dataLabels.enabled).toBe(false);
    expect(options.dataLabels.formatter).toBeUndefined();
    expect(options.series[1].data).toEqual([25.95, null]);
    expect(options.series[2].data).toEqual([-16.02, null]);
    expect(options.tooltip.enabled).toBe(false);
    expect(options.yaxis.labels?.formatter?.(-25)).toBe('-25 €');
  });
  it.each(['light', 'dark'] as const)(
    'verwendet im %s-Theme die Referenzfarben mit dunklem Gewinn und weiter Schraffur',
    (theme) => {
      const options = createRevenueChartConfiguration(points, chartPaletteForTest(theme), false);
      expect(options.colors).toEqual(
        theme === 'light' ? ['#fcc601', '#9ca3af', '#006b73'] : ['#fcc601', '#a8b0bb', '#288b78'],
      );
      expect(options.chart.foreColor).toBe(theme === 'light' ? '#596273' : '#a8a8a8');
      expect(options.grid.borderColor).toBe(theme === 'light' ? '#e2e6ec' : '#373737');
      expect(options.fill.type).toBe('image');
      expect(options.fill.image).toMatchObject({ width: 12, height: 12 });
      const tiles = options.fill.image?.src as string[];
      expect(tiles).toHaveLength(3);
      tiles.forEach((tile, index) => {
        const svg = decodeURIComponent(tile.slice('data:image/svg+xml,'.length));
        expect(svg).toContain(`fill="${options.colors[index]}"`);
        expect(svg).toContain('stroke="#ffffff"');
        expect(svg).not.toContain('var(');
        expect(svg).toContain('stroke-opacity="0.16"');
        expect(svg).toContain('viewBox="0 0 12 12"');
        expect(tile).toMatch(/^data:image\/svg\+xml,/);
        expect(svg).not.toContain('href=');
      });
    },
  );
  it('deaktiviert Animationen bei reduzierter Bewegung und passt das Theme an', () => {
    const options = createRevenueChartConfiguration(points, chartPaletteForTest('dark'), true);
    expect(options.chart.animations?.enabled).toBe(false);
    expect(options.theme.mode).toBe('dark');
    expect(options.stroke.width).toBe(0);
    expect(
      createRevenueChartConfiguration(points, chartPaletteForTest('light'), false).chart.animations
        ?.enabled,
    ).toBe(true);
  });

  it('begrenzt Datumsbeschriftungen auf schmalen Flächen ohne Punkte zu verwerfen', () => {
    const many = Array.from({ length: 31 }, (_, index) => ({
      ...points[0],
      label: `${index + 1}.08.`,
    }));
    const options = createRevenueChartConfiguration(many, chartPaletteForTest('light'), true);
    expect(options.xaxis.tickAmount).toBe(30);
    expect(
      many.map((point) => options.xaxis.labels?.formatter?.(point.label)).filter(Boolean),
    ).toEqual(['1.08.', '6.08.', '11.08.', '16.08.', '21.08.', '26.08.', '31.08.']);
    expect(
      many
        .map((point) => options.responsive[0]?.options?.xaxis?.labels?.formatter?.(point.label))
        .filter(Boolean),
    ).toEqual(['1.08.', '16.08.', '31.08.']);
    expect(options.series[0].data).toHaveLength(31);
    expect(options.xaxis.categories).toHaveLength(31);
  });
  it('zeigt alle zwölf Monatsnamen und erhält Dezember auch auf schmalen Flächen', () => {
    const labels = [
      'Jan',
      'Feb',
      'März',
      'Apr',
      'Mai',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Okt',
      'Nov',
      'Dez',
    ];
    const months = labels.map((label) => ({ ...points[0], label }));
    const options = createRevenueChartConfiguration(months, chartPaletteForTest('light'), true);
    expect(months.map((point) => options.xaxis.labels?.formatter?.(point.label))).toEqual(labels);
    expect(
      months
        .map((point) => options.responsive[0]?.options?.xaxis?.labels?.formatter?.(point.label))
        .filter(Boolean),
    ).toEqual(['Jan', 'Jul', 'Dez']);
  });
  it.each([{ values: [] }, { values: [points[0]] }])(
    'verarbeitet leere oder einzelne Datenpunkte',
    ({ values }) => {
      const options = createRevenueChartConfiguration(values, chartPaletteForTest('light'), true);
      expect(options.series[0].data).toEqual(values.length ? [19.98] : []);
      expect(options.markers.size).toBe(values.length === 1 ? 4 : 0);
    },
  );
  it('formatiert unbekannte und negative Werte fachlich unverändert', () => {
    expect(formatChartAmount(null)).toBe('unbekannt');
    expect(formatChartAmount(-25)).toBe('-25,00 €');
  });
});
