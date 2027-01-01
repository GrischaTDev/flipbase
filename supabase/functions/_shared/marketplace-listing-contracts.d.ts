/** Unvollständige Arbeitskopie; keine Freigabe für eine Anbieteraktion. */
export interface VintedListingContent {
  readonly aiPhoto?: boolean;
  readonly title: string;
  readonly description: string;
  readonly priceCents: number | null;
  readonly currency: 'EUR';
  readonly categoryId: number | null;
  readonly categoryLabel: string;
  readonly brandId: number | null;
  readonly brandLabel: string;
  readonly sizeId: number | null;
  readonly sizeLabel: string;
  readonly conditionId: number | null;
  readonly conditionLabel: string;
  readonly colorIds: readonly number[];
  readonly colorLabels: readonly string[];
  readonly materialIds: readonly number[];
  readonly materialLabels: readonly string[];
  readonly packageSizeId: number | null;
  readonly attributes: Readonly<Record<string, string>>;
}

export type VintedListingChoiceField =
  | 'category'
  | 'brand'
  | 'size'
  | 'condition'
  | 'color'
  | 'material'
  | 'package'
  | 'accessory_department';

export interface VintedListingChoice {
  /** null ist ausschließlich die ausdrückliche Auswahl „Keine Marke“. */
  readonly id: number | null;
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly sizeGroupId: number | null;
}

export interface VintedListingChoiceSnapshot {
  /** Nur bei ausdrücklich bestätigter Pflicht für eine Mehrfachauswahl. */
  readonly required?: true;
  readonly field: VintedListingChoiceField;
  readonly choices: readonly VintedListingChoice[];
  readonly sizeGroupId: number | null;
}

export interface VintedListingCategoryFields {
  readonly categoryId: number;
  readonly fields: readonly VintedListingChoiceSnapshot[];
  readonly unknownFields: readonly string[];
  readonly acceptedPhotoMimeTypes: readonly string[];
  readonly titleMaxLength: number | null;
  readonly descriptionMaxLength: number | null;
  readonly aiPhoto: boolean | null;
  readonly bump: boolean | null;
}

/** Vollständiger Iststand eines eigenen Inserats, wie ihn die Bearbeitungsmaske aktuell zeigt. */
export interface VintedListingCurrentContent {
  readonly externalId: string;
  readonly externalAccountId: string;
  readonly content: VintedListingContent;
  readonly aiPhoto: boolean;
  readonly bump: boolean;
  /** Anbieterbilder in Anzeigereihenfolge; keine privaten Originale. */
  readonly photoUrls: readonly string[];
  /** Aktuelle Auswahlwerte samt Sperren, z. B. nicht mehr wechselbare Marken. */
  readonly schema: VintedListingCategoryFields;
}

export interface VintedListingPhotoMetadata {
  readonly mimeType: string;
  readonly byteSize: number;
}

export interface VintedListingValidationIssue {
  readonly field: string;
  readonly code: 'missing' | 'invalid' | 'unavailable' | 'disabled' | 'limit' | 'unsupported';
}

export type MarketplaceListingAction = 'publish' | 'vinted_draft' | 'update';

/** Unveränderliche private Originale; URLs entstehen erst im autorisierten Ausführungsweg. */
export interface VintedListingPhotoCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: 0 | 90 | 180 | 270;
}
export type VintedListingPhotoFilter =
  'none' | 'lighter' | 'darker' | 'soft' | 'natural' | 'contrast';
export type VintedListingPhotoBorder = 'none' | 'small' | 'medium' | 'large';
export interface VintedListingPhotoAdjustment {
  readonly exposure: number;
  readonly contrast: number;
  readonly warmth: number;
  /** Grün (negativ) bis Magenta (positiv); fehlt bei neutralem Wert. */
  readonly tint?: number;
  readonly saturation: number;
  readonly sharpness: number;
  readonly denoise: number;
  readonly straighten: number;
  readonly flipX: boolean;
}
/** Sichtbare Bearbeitung eines einzelnen Fotos ohne Zuschnitt. */
export interface VintedListingPhotoLook {
  readonly resize: number | null;
  readonly filter?: VintedListingPhotoFilter;
  readonly border?: VintedListingPhotoBorder;
  readonly adjustments?: VintedListingPhotoAdjustment;
}

/** Bearbeitetes Vinted-Foto ohne privates Original: Ausschnitt und bei Bedarf die Optik. */
export interface VintedListingPhotoEdit extends VintedListingPhotoCrop {
  readonly look?: VintedListingPhotoLook;
}
export interface VintedListingPhotoBackgroundCalm {
  readonly maskId: string;
  readonly strength: number;
}
export interface VintedListingPhotoOptions {
  readonly filter?: VintedListingPhotoFilter;
  readonly border?: VintedListingPhotoBorder;
  readonly resize: number | null;
  readonly crops: Readonly<Record<string, VintedListingPhotoCrop>>;
  readonly adjustments?: VintedListingPhotoAdjustment;
  readonly photoAdjustments?: Readonly<Record<string, VintedListingPhotoAdjustment>>;
  readonly backgroundCalm?: Readonly<Record<string, VintedListingPhotoBackgroundCalm>>;
  readonly backgroundReplacements?: Readonly<Record<string, string>>;
}
export interface MarketplaceListingSnapshot {
  readonly photoOptions?: VintedListingPhotoOptions;
  readonly relistExternalId?: string;
  readonly relistStage?: 'delete' | 'publish';
  readonly content: VintedListingContent;
  readonly images: readonly {
    readonly id: string;
    readonly storagePath: string;
    readonly fileName: string;
    readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    readonly byteSize: number;
  }[];
  readonly aiPhoto: boolean;
  readonly bump: false;
  readonly connectionId: string;
  readonly inventoryItemId: string | null;
}

/** Ein Ergebnis gilt nur nach einem erneuten Anbieterabruf als bestätigt. */
export type MarketplaceListingResult =
  | {
      readonly outcome: 'relisting_deleted';
      readonly externalId: string;
      readonly externalAccountId: string;
      readonly verifiedAt: string;
    }
  | {
      readonly outcome: 'confirmed';
      readonly action: MarketplaceListingAction;
      readonly externalId: string;
      readonly externalAccountId: string;
      readonly providerState: 'active' | 'draft' | 'processing';
      readonly verifiedAt: string;
      /** Bestätigtes erstes Vinted-Foto einer Veröffentlichung (nur `images*.vinted.net`). */
      readonly imageUrl?: string;
    }
  | {
      readonly outcome: 'outcome_unknown';
      readonly errorCode: string;
      readonly externalId: string;
      readonly externalAccountId: string;
    }
  | {
      readonly outcome: 'outcome_unknown';
      readonly errorCode: string;
      readonly uploadedPhotoFolders: readonly string[];
      readonly externalAccountId: string;
    }
  | {
      readonly outcome: 'failed' | 'outcome_unknown';
      readonly errorCode: string;
    };
