import type { ImageCrop } from '../../../../../core/models/image-crop';
import type {
  VintedListingPhotoAdjustment,
  VintedListingPhotoBackgroundCalm,
  VintedListingPhotoFilter,
  VintedListingPhotoBorder,
} from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
export type {
  VintedListingPhotoAdjustment,
  VintedListingPhotoBackgroundCalm,
  VintedListingPhotoFilter,
  VintedListingPhotoBorder,
};

export interface VintedListingPhotoOptions {
  readonly filter?: VintedListingPhotoFilter;
  readonly border?: VintedListingPhotoBorder;
  readonly resize: number | null;
  readonly crops: Readonly<Record<string, ImageCrop>>;
  readonly adjustments?: VintedListingPhotoAdjustment;
  readonly photoAdjustments?: Readonly<Record<string, VintedListingPhotoAdjustment>>;
  readonly backgroundCalm?: Readonly<Record<string, VintedListingPhotoBackgroundCalm>>;
  readonly backgroundReplacements?: Readonly<Record<string, string>>;
}

export function hasVintedListingBackgroundReplacement(
  options: VintedListingPhotoOptions | undefined,
): boolean {
  return Object.keys(options?.backgroundReplacements ?? {}).length > 0;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const VALID_FILTERS: readonly VintedListingPhotoFilter[] = [
  'none',
  'lighter',
  'darker',
  'soft',
  'natural',
  'contrast',
];

const ADJUSTMENT_KEYS = [
  'exposure',
  'contrast',
  'warmth',
  'saturation',
  'sharpness',
  'denoise',
  'straighten',
  'flipX',
] as const;

export function emptyVintedListingPhotoAdjustment(): VintedListingPhotoAdjustment {
  return {
    exposure: 0,
    contrast: 0,
    warmth: 0,
    saturation: 0,
    sharpness: 0,
    denoise: 0,
    straighten: 0,
    flipX: false,
  };
}

export function isNeutralVintedListingPhotoAdjustment(
  value: VintedListingPhotoAdjustment | null | undefined,
): boolean {
  if (!value) return true;
  return (
    value.exposure === 0 &&
    value.contrast === 0 &&
    value.warmth === 0 &&
    !value.tint &&
    value.saturation === 0 &&
    value.sharpness === 0 &&
    value.denoise === 0 &&
    value.straighten === 0 &&
    value.flipX === false
  );
}

/** Ein neutrales Einzelfoto zählt nur, wenn für alle übrigen Fotos eine Anpassung gilt. */
export function isPhotoAdjustmentOverride(
  value: VintedListingPhotoAdjustment | null | undefined,
  forAll: VintedListingPhotoAdjustment | null | undefined,
): value is VintedListingPhotoAdjustment {
  return (
    !!value &&
    !(isNeutralVintedListingPhotoAdjustment(value) && isNeutralVintedListingPhotoAdjustment(forAll))
  );
}

/** Ein neutraler Farbstich bleibt ungespeichert, damit ältere Fassungen vergleichbar bleiben. */
export function patchVintedListingPhotoAdjustment(
  base: VintedListingPhotoAdjustment,
  patch: Partial<VintedListingPhotoAdjustment>,
): VintedListingPhotoAdjustment {
  const { tint, ...rest } = { ...base, ...patch };
  return tint ? { ...rest, tint } : rest;
}

export function resolveVintedListingPhotoAdjustment(
  options: VintedListingPhotoOptions,
  imageKey?: string | null,
): VintedListingPhotoAdjustment {
  if (imageKey && options.photoAdjustments?.[imageKey]) {
    return options.photoAdjustments[imageKey];
  }
  return options.adjustments ?? emptyVintedListingPhotoAdjustment();
}

export function isNeutralVintedListingPhotoOptions(
  options: VintedListingPhotoOptions,
  imageKey?: string | null,
): boolean {
  const hasCrop = imageKey ? !!options.crops[imageKey] : Object.keys(options.crops).length > 0;
  const hasBackgroundCalm = imageKey
    ? !!options.backgroundCalm?.[imageKey]
    : !!options.backgroundCalm && Object.keys(options.backgroundCalm).length > 0;
  const adjustment = resolveVintedListingPhotoAdjustment(options, imageKey);
  const hasPhotoAdjustment =
    !imageKey &&
    Object.values(options.photoAdjustments ?? {}).some((value) =>
      isPhotoAdjustmentOverride(value, options.adjustments),
    );
  return (
    options.resize === null &&
    !hasPhotoAdjustment &&
    !hasCrop &&
    !hasBackgroundCalm &&
    !(imageKey
      ? options.backgroundReplacements?.[imageKey]
      : hasVintedListingBackgroundReplacement(options)) &&
    (!options.filter || options.filter === 'none') &&
    (!options.border || options.border === 'none') &&
    isNeutralVintedListingPhotoAdjustment(adjustment)
  );
}

/** Zuschnitt und die Maske der alten Bildgröße sind bereits im hochgeladenen JPEG enthalten. */
export function savedVintedListingPhotoOptions(
  options: VintedListingPhotoOptions,
  sourceKeys: readonly string[],
  targetIds: readonly string[],
): VintedListingPhotoOptions {
  if (!Object.keys(options.crops).length)
    return remapVintedListingPhotoOptions(options, sourceKeys, targetIds);
  const backgroundCalm = { ...options.backgroundCalm };
  for (const key of Object.keys(options.crops)) {
    if (!options.backgroundReplacements?.[key]) delete backgroundCalm[key];
  }
  return remapVintedListingPhotoOptions(
    { ...options, crops: {}, backgroundCalm },
    sourceKeys,
    targetIds,
  );
}

export function remapVintedListingPhotoOptions(
  options: VintedListingPhotoOptions,
  sourceKeys: readonly string[],
  targetIds: readonly string[],
): VintedListingPhotoOptions {
  if (!sourceKeys.length || sourceKeys.length !== targetIds.length) {
    return options;
  }
  const keyMap = new Map<string, string>();
  for (let index = 0; index < sourceKeys.length; index++) {
    keyMap.set(sourceKeys[index]!, targetIds[index]!);
  }
  const crops: Record<string, ImageCrop> = {};
  for (const [key, crop] of Object.entries(options.crops)) {
    const mapped = keyMap.get(key) ?? (targetIds.includes(key) ? key : null);
    if (mapped) crops[mapped] = crop;
  }
  const photoAdjustments: Record<string, VintedListingPhotoAdjustment> = {};
  if (options.photoAdjustments) {
    for (const [key, adj] of Object.entries(options.photoAdjustments)) {
      const mapped = keyMap.get(key) ?? (targetIds.includes(key) ? key : null);
      if (mapped && isPhotoAdjustmentOverride(adj, options.adjustments)) {
        photoAdjustments[mapped] = adj;
      }
    }
  }
  const backgroundCalm: Record<string, VintedListingPhotoBackgroundCalm> = {};
  if (options.backgroundCalm) {
    for (const [key, calm] of Object.entries(options.backgroundCalm)) {
      const mapped = keyMap.get(key) ?? (targetIds.includes(key) ? key : null);
      if (mapped && calm.strength > 0) {
        backgroundCalm[mapped] = calm;
      }
    }
  }
  const backgroundReplacements: Record<string, string> = {};
  for (const [key, replacementId] of Object.entries(options.backgroundReplacements ?? {})) {
    const mapped = keyMap.get(key) ?? (targetIds.includes(key) ? key : null);
    if (mapped) backgroundReplacements[mapped] = replacementId;
  }
  return {
    resize: options.resize,
    crops,
    ...(options.filter ? { filter: options.filter } : {}),
    ...(options.border ? { border: options.border } : {}),
    ...(options.adjustments && !isNeutralVintedListingPhotoAdjustment(options.adjustments)
      ? { adjustments: options.adjustments }
      : {}),
    ...(Object.keys(photoAdjustments).length ? { photoAdjustments } : {}),
    ...(Object.keys(backgroundCalm).length ? { backgroundCalm } : {}),
    ...(Object.keys(backgroundReplacements).length ? { backgroundReplacements } : {}),
  };
}

export function emptyVintedListingPhotoOptions(): VintedListingPhotoOptions {
  return { resize: null, crops: {} };
}

function parsePhotoAdjustment(raw: unknown, fail: () => never): VintedListingPhotoAdjustment {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const adj = raw as Record<string, unknown>;
  if (
    Object.keys(adj).length !== ADJUSTMENT_KEYS.length + (Object.hasOwn(adj, 'tint') ? 1 : 0) ||
    ADJUSTMENT_KEYS.some((key) => !Object.hasOwn(adj, key)) ||
    typeof adj['flipX'] !== 'boolean'
  )
    return fail();
  for (const key of ['exposure', 'contrast', 'warmth', 'saturation', 'tint'] as const) {
    const val = key === 'tint' ? (Object.hasOwn(adj, key) ? adj[key] : 0) : adj[key];
    if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < -50 || val > 50)
      return fail();
  }
  for (const key of ['sharpness', 'denoise'] as const) {
    const val = adj[key];
    if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0 || val > 100)
      return fail();
  }
  const straighten = adj['straighten'];
  if (
    typeof straighten !== 'number' ||
    !Number.isFinite(straighten) ||
    straighten < -15 ||
    straighten > 15 ||
    !Number.isInteger(straighten * 2)
  )
    return fail();
  return {
    exposure: adj['exposure'] as number,
    contrast: adj['contrast'] as number,
    warmth: adj['warmth'] as number,
    ...(adj['tint'] ? { tint: adj['tint'] as number } : {}),
    saturation: adj['saturation'] as number,
    sharpness: adj['sharpness'] as number,
    denoise: adj['denoise'] as number,
    straighten: straighten === 0 ? 0 : straighten,
    flipX: adj['flipX'] as boolean,
  };
}

export function parseVintedImageCrop(raw: unknown): ImageCrop | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const crop = raw as Record<string, unknown>;
  if (
    Object.keys(crop).length !== 5 ||
    !['x', 'y', 'width', 'height'].every(
      (key) => typeof crop[key] === 'number' && Number.isFinite(crop[key]),
    ) ||
    ![0, 90, 180, 270].includes(crop['rotation'] as number)
  )
    return null;
  const { x, y, width, height, rotation } = raw as ImageCrop;
  if (
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1.000000001 ||
    y + height > 1.000000001
  )
    return null;
  return { x, y, width, height, rotation };
}

export function parseVintedListingPhotoOptions(
  value: unknown,
  imageIds: readonly string[],
): VintedListingPhotoOptions {
  if (value == null) return emptyVintedListingPhotoOptions();
  const fail = (): never => {
    throw new Error('Die Bildbearbeitung konnte nicht sicher zugeordnet werden.');
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const options = value as Record<string, unknown>;
  if (
    Object.keys(options).some(
      (key) =>
        ![
          'resize',
          'crops',
          'filter',
          'border',
          'adjustments',
          'photoAdjustments',
          'backgroundCalm',
          'backgroundReplacements',
        ].includes(key),
    ) ||
    !Object.hasOwn(options, 'resize') ||
    (Object.hasOwn(options, 'filter') &&
      !VALID_FILTERS.includes(options['filter'] as VintedListingPhotoFilter)) ||
    (Object.hasOwn(options, 'border') &&
      !['none', 'small', 'medium', 'large'].includes(options['border'] as string)) ||
    (options['resize'] !== null && ![1200, 1600, 2400].includes(options['resize'] as number)) ||
    !options['crops'] ||
    typeof options['crops'] !== 'object' ||
    Array.isArray(options['crops'])
  )
    return fail();
  const crops: Record<string, ImageCrop> = {};
  for (const [id, raw] of Object.entries(options['crops'])) {
    const crop = parseVintedImageCrop(raw);
    if (!imageIds.includes(id) || !crop) return fail();
    crops[id] = crop;
  }
  const adjustments = Object.hasOwn(options, 'adjustments')
    ? parsePhotoAdjustment(options['adjustments'], fail)
    : undefined;
  let photoAdjustments: Record<string, VintedListingPhotoAdjustment> | undefined;
  if (Object.hasOwn(options, 'photoAdjustments')) {
    const rawMap = options['photoAdjustments'];
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return fail();
    photoAdjustments = {};
    for (const [id, raw] of Object.entries(rawMap)) {
      if (!imageIds.includes(id)) return fail();
      photoAdjustments[id] = parsePhotoAdjustment(raw, fail);
    }
  }
  let backgroundCalm: Record<string, VintedListingPhotoBackgroundCalm> | undefined;
  if (Object.hasOwn(options, 'backgroundCalm')) {
    const rawMap = options['backgroundCalm'];
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return fail();
    backgroundCalm = {};
    for (const [id, raw] of Object.entries(rawMap)) {
      if (!imageIds.includes(id) || !raw || typeof raw !== 'object' || Array.isArray(raw))
        return fail();
      const entry = raw as Record<string, unknown>;
      const maskId = entry['maskId'];
      const strength = entry['strength'];
      if (
        Object.keys(entry).length !== 2 ||
        typeof maskId !== 'string' ||
        !UUID_PATTERN.test(maskId) ||
        typeof strength !== 'number' ||
        !Number.isSafeInteger(strength) ||
        strength < 1 ||
        strength > 100
      )
        return fail();
      backgroundCalm[id] = { maskId, strength };
    }
  }
  let backgroundReplacements: Record<string, string> | undefined;
  if (Object.hasOwn(options, 'backgroundReplacements')) {
    const entries = options['backgroundReplacements'];
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return fail();
    backgroundReplacements = {};
    for (const [imageId, replacementId] of Object.entries(entries)) {
      if (
        !imageIds.includes(imageId) ||
        typeof replacementId !== 'string' ||
        !UUID_PATTERN.test(replacementId)
      )
        return fail();
      backgroundReplacements[imageId] = replacementId;
    }
  }
  return {
    resize: options['resize'] as number | null,
    crops,
    ...(Object.hasOwn(options, 'filter')
      ? { filter: options['filter'] as VintedListingPhotoFilter }
      : {}),
    ...(Object.hasOwn(options, 'border')
      ? { border: options['border'] as VintedListingPhotoBorder }
      : {}),
    ...(adjustments ? { adjustments } : {}),
    ...(photoAdjustments ? { photoAdjustments } : {}),
    ...(backgroundCalm ? { backgroundCalm } : {}),
    ...(backgroundReplacements ? { backgroundReplacements } : {}),
  };
}
