import { describe, expect, it, vi } from 'vitest';
import { emptyVintedListingPhotoAdjustment } from './vinted-listing-photo-options';
import {
  PhotoSliderWheel,
  adjustPhotoSeries,
  photoSliderValue,
} from './vinted-photo-adjustment-sliders';

const neutral = emptyVintedListingPhotoAdjustment();

describe('Regler der Fotoreihe', () => {
  it('begrenzt und rundet auf die Schrittweite', () => {
    expect(photoSliderValue('warmth', 80)).toBe(50);
    expect(photoSliderValue('denoise', -4)).toBe(0);
    expect(photoSliderValue('straighten', 1.3)).toBe(1.5);
    expect(Object.is(photoSliderValue('tint', -0.2), 0)).toBe(true);
  });

  it('erhält bei einer Änderung für alle den Abstand angeglichener Fotos', () => {
    const matched = { ...neutral, exposure: -6, tint: 4 };
    const series = adjustPhotoSeries(
      { adjustments: neutral, photoAdjustments: { a: matched } },
      { exposure: 10 },
      null,
    );
    expect(series.adjustments.exposure).toBe(10);
    expect(series.photoAdjustments['a']).toMatchObject({ exposure: 4, tint: 4 });
  });

  it('entfernt die Einzelanpassung, sobald sie der Reihe entspricht', () => {
    const series = { adjustments: neutral, photoAdjustments: {} };
    const changed = adjustPhotoSeries(series, { warmth: 5 }, 'a');
    expect(changed.photoAdjustments['a']?.warmth).toBe(5);
    expect(adjustPhotoSeries(changed, { warmth: 0 }, 'a').photoAdjustments).toEqual({});
  });

  it('sammelt kleine Mausradbewegungen je Regler', () => {
    const wheel = new PhotoSliderWheel();
    const event = (deltaY: number) =>
      ({ deltaY, deltaX: 0, deltaMode: 0, preventDefault: vi.fn() }) as unknown as WheelEvent;
    expect(wheel.steps('warmth', event(-30))).toBeNull();
    expect(wheel.steps('tint', event(-30))).toBeNull();
    expect(wheel.steps('warmth', event(-30))).toBe(1);
  });
});
