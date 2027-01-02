export type VintedTryonGarmentSlot =
  'scarf' | 'top' | 'jacket' | 'pants' | 'dress' | 'bag' | 'shoes' | 'accessory' | 'other';

export type VintedTryonFraming = 'full_body' | 'upper_body' | 'closeup' | 'flatlay';
export type VintedTryonStyle = 'headless' | 'female' | 'male' | 'unisex';
export type VintedTryonSetting =
  'daylight_studio' | 'minimal_outdoor' | 'mirror_home' | 'neutral_wall';

export interface VintedPhotoTryonTemplate {
  readonly id: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly garmentSlot: VintedTryonGarmentSlot;
  readonly framing: VintedTryonFraming;
  readonly style: VintedTryonStyle;
  readonly setting: VintedTryonSetting;
  readonly notes: string;
  readonly storagePath: string;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly byteSize: number;
  readonly previewUrl: string | null;
  readonly createdAt: string;
}

export interface VintedPhotoTryonGenerateRequest {
  readonly workspaceId: string;
  readonly productBlob: Blob;
  readonly mirrorSelfie?: boolean;
  readonly templateBlob?: Blob | null;
  readonly garmentSlot: VintedTryonGarmentSlot;
  readonly framing: VintedTryonFraming;
  readonly style: VintedTryonStyle;
  readonly setting: VintedTryonSetting;
  readonly customPrompt?: string;
}

export interface VintedPhotoTryonTemplateSaveInput {
  readonly name: string;
  readonly garmentSlot: VintedTryonGarmentSlot;
  readonly framing: VintedTryonFraming;
  readonly style: VintedTryonStyle;
  readonly setting: VintedTryonSetting;
  readonly notes?: string;
}

export const TRYON_GARMENT_SLOT_OPTIONS: readonly {
  readonly value: VintedTryonGarmentSlot;
  readonly label: string;
}[] = [
  { value: 'scarf', label: 'Schal / Tuch' },
  { value: 'top', label: 'Oberteil / Pullover' },
  { value: 'jacket', label: 'Jacke / Mantel' },
  { value: 'pants', label: 'Hose / Rock' },
  { value: 'dress', label: 'Kleid / Jumpsuit' },
  { value: 'bag', label: 'Tasche / Rucksack' },
  { value: 'shoes', label: 'Schuhe / Stiefel' },
  { value: 'accessory', label: 'Accessoire' },
  { value: 'other', label: 'Sonstiges' },
];

export const TRYON_FRAMING_OPTIONS: readonly {
  readonly value: VintedTryonFraming;
  readonly label: string;
}[] = [
  { value: 'upper_body', label: 'Oberkörper' },
  { value: 'full_body', label: 'Ganzkörper' },
  { value: 'closeup', label: 'Detail-Nahaufnahme' },
  { value: 'flatlay', label: 'Outfit flach ausgelegt' },
];

export const TRYON_STYLE_OPTIONS: readonly {
  readonly value: VintedTryonStyle;
  readonly label: string;
}[] = [
  { value: 'headless', label: 'Neutral (ohne Gesicht)' },
  { value: 'female', label: 'Damen' },
  { value: 'male', label: 'Herren' },
  { value: 'unisex', label: 'Unisex' },
];

export const TRYON_SETTING_OPTIONS: readonly {
  readonly value: VintedTryonSetting;
  readonly label: string;
}[] = [
  { value: 'daylight_studio', label: 'Helles Tageslicht' },
  { value: 'minimal_outdoor', label: 'Minimalistisch draußen' },
  { value: 'mirror_home', label: 'Wohnraum-Atmosphäre' },
  { value: 'neutral_wall', label: 'Neutrale Wand' },
];

export function tryonGarmentSlotLabel(slot: VintedTryonGarmentSlot): string {
  return TRYON_GARMENT_SLOT_OPTIONS.find((item) => item.value === slot)?.label ?? 'Artikel';
}

export function isVintedTryonFileName(fileName: string): boolean {
  // Entwürfe behalten den beim Generieren oder Mediathek-Import vergebenen Dateinamen.
  return /^(?:tragebild-(?:\d+|[\da-f-]{36})|ki-tragebild(?:-.+)?)\.(?:png|webp|jpg)$/iu.test(
    fileName,
  );
}
