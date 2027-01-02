import {
  isPhotoAdjustmentOverride,
  patchVintedListingPhotoAdjustment,
  type VintedListingPhotoAdjustment,
} from './vinted-listing-photo-options';

export type VintedPhotoSliderKey = Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>;

export interface VintedPhotoAdjustmentSliderSpec {
  readonly key: VintedPhotoSliderKey;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: string;
  readonly bipolar: boolean;
}

const lightColor = (key: VintedPhotoSliderKey, label: string): VintedPhotoAdjustmentSliderSpec => ({
  key,
  label,
  min: -50,
  max: 50,
  step: 1,
  unit: '',
  bipolar: true,
});

export const LIGHT_COLOR_SLIDERS: readonly VintedPhotoAdjustmentSliderSpec[] = [
  lightColor('exposure', 'Belichtung'),
  lightColor('contrast', 'Kontrast'),
  lightColor('warmth', 'Farbtemperatur'),
  lightColor('tint', 'Tönung'),
  lightColor('saturation', 'Sättigung'),
];

export const DETAIL_SLIDERS: readonly VintedPhotoAdjustmentSliderSpec[] = [
  { key: 'sharpness', label: 'Schärfe', min: 0, max: 100, step: 1, unit: '', bipolar: false },
  { key: 'denoise', label: 'Rauschminderung', min: 0, max: 100, step: 1, unit: '', bipolar: false },
  {
    key: 'straighten',
    label: 'Ausrichtung',
    min: -15,
    max: 15,
    step: 0.5,
    unit: '°',
    bipolar: true,
  },
];

const SLIDERS = new Map(
  [...LIGHT_COLOR_SLIDERS, ...DETAIL_SLIDERS].map((slider) => [slider.key, slider]),
);

/** Auf den erlaubten Bereich und die Schrittweite gerundeter Reglerwert. */
export function photoSliderValue(key: VintedPhotoSliderKey, value: number): number {
  const { min, max, step } = SLIDERS.get(key)!;
  const rounded = Math.round(Math.min(max, Math.max(min, value)) / step) * step;
  return rounded === 0 ? 0 : rounded;
}

/** Setzt das Mausrad in ganze Reglerschritte um; kleine Bewegungen sammeln sich je Regler. */
export class PhotoSliderWheel {
  private readonly accumulated = new Map<VintedPhotoSliderKey, number>();

  steps(key: VintedPhotoSliderKey, event: WheelEvent): number | null {
    const delta = event.deltaY !== 0 ? event.deltaY : event.shiftKey ? event.deltaX : 0;
    if (delta === 0) return null;
    event.preventDefault();
    const pixels = event.deltaMode === 1 ? delta * 33 : event.deltaMode === 2 ? delta * 120 : delta;
    const total = (this.accumulated.get(key) ?? 0) + pixels;
    if (Math.abs(total) < 40) {
      this.accumulated.set(key, total);
      return null;
    }
    this.accumulated.set(key, 0);
    return (total < 0 ? 1 : -1) * (event.shiftKey ? 5 : 1) * SLIDERS.get(key)!.step;
  }
}

export interface PhotoSeriesAdjustments {
  readonly adjustments: VintedListingPhotoAdjustment;
  readonly photoAdjustments: Readonly<Record<string, VintedListingPhotoAdjustment>>;
}

/** Ändert Regler für ein einzelnes Foto oder ohne Bildschlüssel für die ganze Fotoreihe. */
export function adjustPhotoSeries(
  { adjustments, photoAdjustments }: PhotoSeriesAdjustments,
  patch: Partial<VintedListingPhotoAdjustment>,
  photo: string | null,
): PhotoSeriesAdjustments {
  if (photo === null)
    return {
      adjustments: patchVintedListingPhotoAdjustment(adjustments, patch),
      photoAdjustments: shiftPhotoAdjustments(adjustments, patch, photoAdjustments),
    };
  const next = patchVintedListingPhotoAdjustment(photoAdjustments[photo] ?? adjustments, patch);
  const others = withoutPhotoAdjustment(photoAdjustments, photo);
  return {
    adjustments,
    photoAdjustments: isPhotoAdjustmentOverride(next, adjustments)
      ? { ...others, [photo]: next }
      : others,
  };
}

export function withoutPhotoAdjustment(
  photoAdjustments: PhotoSeriesAdjustments['photoAdjustments'],
  photo: string,
): PhotoSeriesAdjustments['photoAdjustments'] {
  return Object.fromEntries(Object.entries(photoAdjustments).filter(([key]) => key !== photo));
}

/**
 * Eine Änderung für alle Fotos verschiebt auch einzeln angepasste Fotos um denselben Betrag.
 * Ihr Abstand zueinander, etwa nach dem Angleichen der Farben, bleibt dadurch erhalten.
 */
function shiftPhotoAdjustments(
  before: VintedListingPhotoAdjustment,
  patch: Partial<VintedListingPhotoAdjustment>,
  perPhoto: Readonly<Record<string, VintedListingPhotoAdjustment>>,
): Readonly<Record<string, VintedListingPhotoAdjustment>> {
  return Object.fromEntries(
    Object.entries(perPhoto).map(([photo, current]) => {
      const next: Partial<Record<VintedPhotoSliderKey, number>> = {};
      for (const key of SLIDERS.keys()) {
        const value = patch[key];
        if (value !== undefined)
          next[key] = photoSliderValue(key, (current[key] ?? 0) + value - (before[key] ?? 0));
      }
      return [
        photo,
        patchVintedListingPhotoAdjustment(current, {
          ...next,
          ...(patch.flipX === undefined ? {} : { flipX: patch.flipX }),
        }),
      ];
    }),
  );
}
