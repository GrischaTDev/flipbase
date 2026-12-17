import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { createRevenueChartConfiguration } from '../app/shared/components/revenue-chart/revenue-chart.config';
import { chartPaletteForTest, themeColors } from '../test-support/theme-colors.fixture';

const utilityColors = postcss.parse(
  readFileSync(new URL('./flipbase-tailwind-tokens.css', import.meta.url), 'utf8'),
);

function contrast(foreground: string, background: string): number {
  const luminance = (value: string) => {
    const color = value.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
    const channels = [1, 3, 5].map(
      (offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255,
    );
    const [red, green, blue] = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe('Gemeinsame Theme-Farben', () => {
  it.each(['light', 'dark'] as const)(
    'hält Badge, Diagramme und Platzhalter im %s-Theme lesbar',
    (theme) => {
      const { getPropertyValue: color } = themeColors(theme, 'admin');
      const badgeText = color('--fb-badge-on-brand');
      const badgeBackground = color('--fb-badge-brand');
      expect(theme === 'light' ? badgeText : badgeBackground).toMatch(/^#([0-9a-f]{2})\1\1$/);
      expect(contrast(badgeText, badgeBackground)).toBeGreaterThanOrEqual(4.5);

      const advertising = chartPaletteForTest(theme).advertising;
      expect(contrast(advertising, color('--fb-bg-surface'))).toBeGreaterThanOrEqual(3);
      expect(contrast(advertising, color('--fb-color-brand'))).toBeGreaterThanOrEqual(3);

      const bucket = color('--fb-chart-3');
      expect([color('--fb-chart-1'), color('--fb-chart-2'), color('--fb-chart-4')]).not.toContain(
        bucket,
      );
      expect(contrast(bucket, color('--fb-bg-surface'))).toBeGreaterThanOrEqual(4.5);

      for (const tone of ['ice', 'silver', 'sage', 'blue', 'lilac']) {
        const background = color(`--fb-product-placeholder-${tone}`);
        expect(contrast(color('--fb-text-muted'), background)).toBeGreaterThanOrEqual(3);
      }
    },
  );
});

describe('Finanzfarben im Admin', () => {
  it.each([
    { theme: 'light', background: '#ffffff' },
    { theme: 'dark', background: '#2b2b2b' },
  ] as const)(
    'erhält im $theme-Theme das lesbare Admin-Rot unabhängig von der ruhigen Chartpalette',
    (mode) => {
      const chartRed = createRevenueChartConfiguration([], chartPaletteForTest(mode.theme), true)
        .colors[1];
      const badgeRed = themeColors(mode.theme).getPropertyValue('--fb-color-admin-surface');
      expect(badgeRed).toBe('#dc2626');
      expect(chartRed).toBe(mode.theme === 'light' ? '#9ca3af' : '#a8b0bb');
      expect(contrast(badgeRed, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each([
    { theme: 'light', background: '#ffffff' },
    { theme: 'dark', background: '#2b2b2b' },
  ] as const)('liefert auf $background lesbares Grün und Rot für Finanztabellen', (mode) => {
    const { getPropertyValue } = themeColors(mode.theme);
    const positive = getPropertyValue('--fb-color-finance-positive-text');
    const negative = getPropertyValue('--fb-color-finance-negative-text');
    expect(positive).toMatch(/^#[0-9a-f]{6}$/);
    expect(negative).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(positive, mode.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(negative, mode.background)).toBeGreaterThanOrEqual(4.5);
    const rgb = (color: string) =>
      [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16));
    const [positiveRed, positiveGreen, positiveBlue] = rgb(positive);
    const [negativeRed, negativeGreen, negativeBlue] = rgb(negative);
    expect(positiveGreen).toBeGreaterThan(Math.max(positiveRed, positiveBlue));
    expect(negativeRed).toBeGreaterThan(Math.max(negativeGreen, negativeBlue));
  });

  it('stellt die beiden Finanzfarben als Tailwind-Klassen bereit', () => {
    const declarations = new Map<string, string>();
    utilityColors.walkDecls(/^--color-fb-finance-/, (entry) => {
      declarations.set(entry.prop, entry.value);
    });
    expect(declarations.get('--color-fb-finance-positive')).toBe(
      'var(--fb-color-finance-positive-text)',
    );
    expect(declarations.get('--color-fb-finance-negative')).toBe(
      'var(--fb-color-finance-negative-text)',
    );
  });
});
