import { describe, expect, it } from 'vitest';
import { themeColors } from '../../../../test-support/theme-colors.fixture';

function contrast(foreground: string, background: string): number {
  const luminance = (color: string) => {
    const [red, green, blue] = [1, 3, 5]
      .map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255)
      .map((channel) =>
        channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
      );
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe('Platzhalter der gemeinsamen Auswahl', () => {
  it.each(['light', 'dark'] as const)(
    'bleibt im %s-Theme ruhend und beim Überfahren lesbar',
    (theme) => {
      const { getPropertyValue: color } = themeColors(theme, 'admin');
      const muted = color('--fb-text-muted');
      const secondary = color('--fb-text-secondary');
      const control = color('--fb-control-bg');
      const hover = color('--fb-control-hover');
      for (const value of [muted, secondary, control, hover])
        expect(value).toMatch(/^#[0-9a-f]{6}$/u);

      // Ruhend gedämpft, beim Überfahren in der zweiten Textfarbe (siehe Template):
      // Das gedämpfte Grau erreicht dunkel auf der Hover-Fläche nur 3,94:1.
      expect(contrast(muted, control)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(secondary, hover)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
