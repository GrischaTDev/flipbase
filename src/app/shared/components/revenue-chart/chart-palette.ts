import type { AppTheme } from '../../../core/services/theme.service';

export type ChartPalette = ReturnType<typeof readChartPalette>;

/** Eingebettete SVG-Bilder erben keine CSS-Variablen vom umgebenden Dokument. */
export function readChartPalette(
  mode: AppTheme,
  styles: Pick<CSSStyleDeclaration, 'getPropertyValue'> | undefined = typeof document ===
  'undefined'
    ? undefined
    : getComputedStyle(document.documentElement),
) {
  const color = (property: string) => styles?.getPropertyValue(property).trim() || 'currentColor';
  return {
    mode,
    brand: color('--fb-color-brand'),
    advertising: color('--fb-chart-advertising'),
    expenses: color('--fb-chart-expenses'),
    profit: color('--fb-chart-profit'),
    stripe: color('--fb-chart-stripe'),
    ticks: color('--fb-text-muted'),
    grid: color('--fb-line'),
  };
}
