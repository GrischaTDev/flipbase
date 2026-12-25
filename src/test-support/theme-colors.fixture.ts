import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import type { AppTheme } from '../app/core/services/theme.service';
import { readChartPalette } from '../app/features/marketplaces/models/chart-palette';

const styles = postcss.parse(
  readFileSync(new URL('../styles/flipbase-theme.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../styles/flipbase-color-palette.css', import.meta.url), 'utf8'),
);

const shell = postcss.parse(
  readFileSync(new URL('../styles/flipbase-shell.css', import.meta.url), 'utf8'),
);

export function themeColors(mode: AppTheme, scope: 'root' | 'admin' = 'root') {
  const values = new Map<string, string>();
  styles.walkRules((rule) => {
    if (rule.parent?.type !== 'root') return;
    if (rule.selector !== ':root' && !(mode === 'dark' && rule.selector === 'html.dark')) return;
    rule.walkDecls(/^--fb-/, (entry) => {
      values.set(entry.prop, entry.value);
    });
  });
  if (scope === 'admin') {
    const selector = mode === 'dark' ? 'html.dark' : 'html:not(.dark)';
    shell.walkRules((rule) => {
      if (!rule.selector.includes('app-shell.fb-admin')) return;
      // Die Grundregel gilt hell und dunkel; sie leitet die Bedienfarben um.
      if (!rule.selectors.includes('app-shell.fb-admin') && !rule.selector.startsWith(selector))
        return;
      rule.walkDecls(/^--fb-/, (entry) => {
        values.set(entry.prop, entry.value);
      });
    });
  }
  return {
    getPropertyValue(property: string) {
      const value = values.get(property) ?? '';
      const alias = /^var\((--fb-[\w-]+)\)$/.exec(value);
      return alias ? (values.get(alias[1]) ?? '') : value;
    },
  };
}

export function chartPaletteForTest(mode: AppTheme) {
  return readChartPalette(mode, themeColors(mode));
}
