import type {
  VintedListingPhotoAdjustment,
  VintedListingPhotoLook,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';

const FILTERS = ['none', 'lighter', 'darker', 'soft', 'natural', 'contrast'];
const BORDERS = ['none', 'small', 'medium', 'large'];
const SLIDERS = {
  exposure: [-50, 50, 1],
  contrast: [-50, 50, 1],
  warmth: [-50, 50, 1],
  tint: [-50, 50, 1],
  saturation: [-50, 50, 1],
  sharpness: [0, 100, 1],
  denoise: [0, 100, 1],
  straighten: [-15, 15, 0.5],
} as const;

/** Streng geprüfte Optik aus einem Bearbeitungsauftrag; `null` bei unbekannten oder ungültigen Werten. */
export function parseVintedListingPhotoLook(input: unknown): VintedListingPhotoLook | null {
  const look = record(input);
  if (
    !look ||
    !('resize' in look) ||
    Object.keys(look).some((key) => !['resize', 'filter', 'border', 'adjustments'].includes(key)) ||
    ![null, 1200, 1600, 2400].includes(look.resize as number | null) ||
    ('filter' in look && !FILTERS.includes(look.filter as string)) ||
    ('border' in look && !BORDERS.includes(look.border as string)) ||
    ('adjustments' in look && !validAdjustment(look.adjustments))
  )
    return null;
  return {
    resize: look.resize as number | null,
    ...('filter' in look ? { filter: look.filter as VintedListingPhotoLook['filter'] } : {}),
    ...('border' in look ? { border: look.border as VintedListingPhotoLook['border'] } : {}),
    ...('adjustments' in look
      ? { adjustments: look.adjustments as VintedListingPhotoAdjustment }
      : {}),
  };
}

function record(input: unknown): Record<string, unknown> | null {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

function validAdjustment(input: unknown): boolean {
  const adjustment = record(input);
  if (!adjustment || typeof adjustment.flipX !== 'boolean') return false;
  const sliders = Object.entries(SLIDERS).filter(([key]) => key !== 'tint' || key in adjustment);
  return (
    Object.keys(adjustment).length === sliders.length + 1 &&
    sliders.every(([key, [min, max, step]]) => {
      const value = adjustment[key];
      return (
        typeof value === 'number' && value >= min && value <= max && Number.isInteger(value / step)
      );
    })
  );
}
