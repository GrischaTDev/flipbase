import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import type { AppTheme } from '../app/core/services/theme.service';
import { readChartPalette } from '../app/features/marketplaces/shared/models/chart-palette';

const styles = postcss.parse(
  readFileSync(new URL('../styles/flipbase-theme.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../styles/flipbase-color-palette.css', import.meta.url), 'utf8'),
);

export function themeColors(mode: AppTheme) {
  const values = new Map<string, string>();
  styles.walkRules((rule) => {
    if (rule.parent?.type !== 'root') return;
    if (rule.selector !== ':root' && !(mode === 'dark' && rule.selector === 'html.dark')) return;
    rule.walkDecls(/^--fb-/, (entry) => {
      values.set(entry.prop, entry.value);
    });
  });
  const getPropertyValue = (property: string): string => {
    const value = values.get(property) ?? '';
    const alias = /^var\((--fb-[\w-]+)\)$/.exec(value);
    return alias ? getPropertyValue(alias[1]) : value;
  };
  return { getPropertyValue };
}

export function chartPaletteForTest(mode: AppTheme) {
  return readChartPalette(mode, themeColors(mode));
}
