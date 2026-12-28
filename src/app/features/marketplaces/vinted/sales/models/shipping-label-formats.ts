export type ShippingLabelFormatId =
  'thermal-100x150' | 'a6-105x148' | 'thermal-100x100' | 'original';

export type LabelRotation = 0 | 90 | 180 | 270;

/** Normierter Zuschnitt im sichtbaren Seitenkoordinatensystem (Ursprung oben links, 0..1). */
export interface NormalizedCropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ShippingLabelFormatOption {
  readonly id: ShippingLabelFormatId;
  readonly label: string;
  readonly shortLabel: string;
  readonly widthMm: number | null;
  readonly heightMm: number | null;
}

export const FULL_PAGE_CROP: NormalizedCropRect = { x: 0, y: 0, width: 1, height: 1 };

export const DEFAULT_SHIPPING_LABEL_FORMAT: ShippingLabelFormatId = 'thermal-100x150';

/** 1 Zoll = 25,4 mm = 72 PDF-Punkte. */
export const MM_TO_PDF_POINTS = 72 / 25.4;

/** Standard-Auflösung des Munbyn RW403B und vergleichbarer 203-DPI-Thermodrucker. */
export const THERMAL_PRINTER_DPI = 203;

export const SHIPPING_LABEL_FORMATS: readonly ShippingLabelFormatOption[] = [
  {
    id: 'thermal-100x150',
    label: '100 × 150 mm (4×6″ Standard)',
    shortLabel: '100 × 150 mm',
    widthMm: 100,
    heightMm: 150,
  },
  {
    id: 'a6-105x148',
    label: 'DIN A6 (105 × 148 mm)',
    shortLabel: 'DIN A6',
    widthMm: 105,
    heightMm: 148,
  },
  {
    id: 'thermal-100x100',
    label: '100 × 100 mm (4×4″)',
    shortLabel: '100 × 100 mm',
    widthMm: 100,
    heightMm: 100,
  },
  {
    id: 'original',
    label: 'Originalformat (z. B. DIN A4)',
    shortLabel: 'Original',
    widthMm: null,
    heightMm: null,
  },
] as const;

const STORAGE_KEY = 'flipbase-shipping-label-format';
const VALID_FORMAT_IDS = new Set<string>(SHIPPING_LABEL_FORMATS.map((item) => item.id));

export function getShippingLabelFormat(id: ShippingLabelFormatId): ShippingLabelFormatOption {
  return SHIPPING_LABEL_FORMATS.find((item) => item.id === id) ?? SHIPPING_LABEL_FORMATS[0];
}

export function isShippingLabelFormatId(value: unknown): value is ShippingLabelFormatId {
  return typeof value === 'string' && VALID_FORMAT_IDS.has(value);
}

export function readSavedShippingLabelFormat(): ShippingLabelFormatId {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return isShippingLabelFormatId(raw) ? raw : DEFAULT_SHIPPING_LABEL_FORMAT;
  } catch {
    return DEFAULT_SHIPPING_LABEL_FORMAT;
  }
}

export function saveShippingLabelFormat(id: ShippingLabelFormatId): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, id);
  } catch {
    // Privater Modus oder blockierter Speicher: still ignorieren.
  }
}

export function mmToPdfPoints(mm: number): number {
  return mm * MM_TO_PDF_POINTS;
}

export function pdfPointsToMm(points: number): number {
  return points / MM_TO_PDF_POINTS;
}

export function mmToPrinterDots(mm: number, dpi = THERMAL_PRINTER_DPI): number {
  return Math.max(8, Math.round((mm * dpi) / 25.4));
}

/** TSPL-BITMAP erwartet ganze Bytes pro Zeile (Vielfaches von 8 Punkten). */
export function alignDotsToByteWidth(dots: number): number {
  return Math.max(8, Math.ceil(dots / 8) * 8);
}

export function normalizeLabelRotation(degrees: number): LabelRotation {
  const normalized = (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) return normalized;
  return 0;
}

export function rotateClockwise(rotation: LabelRotation): LabelRotation {
  return normalizeLabelRotation(rotation + 90);
}

export function resolveLabelTargetSizeMm(
  formatId: ShippingLabelFormatId,
  fallbackWidthPt: number,
  fallbackHeightPt: number,
): { readonly widthMm: number; readonly heightMm: number } {
  const format = getShippingLabelFormat(formatId);
  if (format.widthMm !== null && format.heightMm !== null) {
    return { widthMm: format.widthMm, heightMm: format.heightMm };
  }
  return {
    widthMm: Math.max(20, Math.round(pdfPointsToMm(fallbackWidthPt) * 10) / 10),
    heightMm: Math.max(20, Math.round(pdfPointsToMm(fallbackHeightPt) * 10) / 10),
  };
}

/** Für Bluetooth-Thermodruck wird bei „Original“ auf das Standard-100×150-mm-Etikett gewechselt. */
export function resolveThermalSizeMm(formatId: ShippingLabelFormatId): {
  readonly widthMm: number;
  readonly heightMm: number;
} {
  const format = getShippingLabelFormat(formatId);
  if (format.widthMm !== null && format.heightMm !== null) {
    return { widthMm: format.widthMm, heightMm: format.heightMm };
  }
  return { widthMm: 100, heightMm: 150 };
}
