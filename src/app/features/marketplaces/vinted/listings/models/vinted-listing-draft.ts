import {
  parseVintedImageCrop,
  parseVintedListingPhotoOptions,
  type VintedListingPhotoOptions,
} from '../../photos/models/vinted-listing-photo-options';
import {
  parseVintedListingContent,
  type VintedListingContent,
  type VintedListingTemplateFields,
} from './vinted-listing-content';
import { validateFavoriteOffer } from '../../messages/models/vinted-favorite-messages';
import type { ImageCrop } from '../../../../../core/models/image-crop';

export interface VintedListingImage {
  readonly originalImageId?: string;
  readonly originalImage?: VintedListingImage;
  readonly originalCrop?: ImageCrop;
  readonly id: string;
  readonly storagePath: string;
  readonly fileName: string;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly byteSize: number;
}
export interface VintedListingDraft {
  readonly photoOptions?: VintedListingPhotoOptions;
  readonly relistExternalId?: string | null;
  readonly favoriteDiscountPercent?: number | null;
  readonly id: string;
  readonly workspaceId: string;
  readonly connectionId: string | null;
  readonly revision: number;
  readonly content: VintedListingContent;
  readonly images: readonly VintedListingImage[];
  readonly inventoryItemId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface VintedListingTemplate {
  readonly id: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly fields: VintedListingTemplateFields;
  readonly revision: number;
  readonly updatedAt: string;
}
function invalid(): never {
  throw new Error(
    'Die Inseratangaben konnten nicht sicher zugeordnet werden. Lade die Seite erneut.',
  );
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return invalid();
  return value;
}
export function listingIdentifier(value: unknown): string {
  const id = text(value);
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return invalid();
  return id;
}
function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return invalid();
  return value;
}
function timestamp(value: unknown): string {
  const result = text(value);
  if (!/^\d{4}-\d\d-\d\dT/.test(result) || !Number.isFinite(Date.parse(result))) return invalid();
  return result;
}
function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}

export function parseVintedListingImages(
  images: unknown,
  workspaceId: string,
  draftId: string,
  includeOriginal = false,
): readonly VintedListingImage[] {
  if (!Array.isArray(images) || images.length > 100) return invalid();
  const imageIds = new Set<string>();
  return images.map((value): VintedListingImage => {
    const image = record(value);
    const imageId = listingIdentifier(image['id']);
    const storagePath = text(image['storagePath']);
    const mimeType = image['mimeType'];
    const byteSize = image['byteSize'];
    if (
      imageIds.has(imageId) ||
      !storagePath.startsWith(`${workspaceId}/${draftId}/`) ||
      storagePath.split('/').length !== 3 ||
      storagePath.includes('..') ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(String(mimeType)) ||
      typeof byteSize !== 'number' ||
      !Number.isSafeInteger(byteSize) ||
      byteSize < 1 ||
      byteSize > 52428800
    )
      return invalid();
    imageIds.add(imageId);
    const originalCrop = parseVintedImageCrop(image['originalCrop']);
    if (image['originalCrop'] != null && !originalCrop) return invalid();
    if (!includeOriginal && (originalCrop || image['originalImage'] != null)) return invalid();
    const originalImage =
      image['originalImage'] == null
        ? null
        : parseVintedListingImages([image['originalImage']], workspaceId, draftId)[0];
    if (originalImage && (!originalCrop || originalImage.id !== image['originalImageId']))
      return invalid();
    return {
      id: imageId,
      ...(originalImage ? { originalImage } : {}),
      ...(originalCrop
        ? { originalCrop, originalImageId: listingIdentifier(image['originalImageId']) }
        : {}),
      storagePath,
      fileName: text(image['fileName']),
      mimeType: mimeType as VintedListingImage['mimeType'],
      byteSize,
    };
  });
}

export function parseVintedListingDraft(
  value: unknown,
  workspaceId: string,
  expectedId?: string,
): VintedListingDraft {
  const data = record(value);
  const id = listingIdentifier(data['id']);
  const relistExternalId = data['relistExternalId'];
  if (
    relistExternalId != null &&
    (typeof relistExternalId !== 'string' || !/^[1-9][0-9]{0,31}$/.test(relistExternalId))
  )
    return invalid();
  if (data['workspaceId'] !== workspaceId || (expectedId && expectedId !== id)) return invalid();
  const { favoriteDiscountPercent, ...content } = record(data['content']);
  if (
    favoriteDiscountPercent != null &&
    (typeof favoriteDiscountPercent !== 'number' ||
      !validateFavoriteOffer({ type: 'percentage', value: favoriteDiscountPercent }))
  )
    return invalid();
  const images = parseVintedListingImages(data['images'], workspaceId, id);
  return {
    id,
    workspaceId,
    relistExternalId: relistExternalId as string | null | undefined,
    connectionId: nullableText(data['connectionId']),
    revision: revision(data['revision']),
    content: parseVintedListingContent(content),
    ...(favoriteDiscountPercent !== undefined ? { favoriteDiscountPercent } : {}),
    images,
    photoOptions: parseVintedListingPhotoOptions(
      data['photoOptions'],
      images.map((image) => image.id),
    ),
    inventoryItemId: nullableText(data['inventoryItemId']),
    createdAt: timestamp(data['createdAt']),
    updatedAt: timestamp(data['updatedAt']),
  };
}
export function parseVintedListingTemplate(
  value: unknown,
  workspaceId: string,
): VintedListingTemplate {
  const data = record(value);
  if (data['workspaceId'] !== workspaceId) return invalid();
  const fields = record(data['fields']);
  const validated = parseVintedListingContent(fields);
  return {
    id: listingIdentifier(data['id']),
    workspaceId,
    name: text(data['name']),
    revision: revision(data['revision']),
    updatedAt: timestamp(data['updatedAt']),
    fields: Object.fromEntries(
      Object.keys(fields).map((key) => [key, validated[key as keyof VintedListingContent]]),
    ),
  };
}
export class VintedListingStorageError extends Error {
  constructor(
    readonly code: 'conflict' | 'forbidden' | 'unavailable' | 'request_failed' | 'sync_required',
    message?: string,
  ) {
    super(
      message ??
        (code === 'conflict'
          ? 'Der Entwurf wurde auf einem anderen Gerät geändert. Deine Eingabe bleibt erhalten.'
          : code === 'forbidden'
            ? 'Du hast keinen Zugriff auf dieses Konto.'
            : code === 'unavailable'
              ? 'Die Inseratentwürfe sind auf diesem Server noch nicht verfügbar.'
              : 'Die Änderungen konnten nicht gespeichert werden. Deine Eingabe bleibt erhalten.'),
    );
  }
}
const catalogCorrectionFields: Readonly<Record<string, string>> = {
  'Wähle im Entwurf eine aktuelle Vinted-Kategorie.': 'category',
  'Wähle im Entwurf eine Vinted-Unterkategorie.': 'category',
  'Wähle eine Vinted-Größe für diese Kategorie.': 'size',
  'Die gewählte Größe passt nicht zur Vinted-Kategorie.': 'size',
  'Wähle im Entwurf einen gültigen Wert für „Zustand“.': 'condition',
  'Wähle im Entwurf einen gültigen Wert für „Paketgröße“.': 'package',
  'Wähle im Entwurf einen gültigen Wert für „Zielgruppe“.': 'accessory_department',
  'Wähle die Marke im Entwurf erneut aus.': 'brand',
};

/** Die Datenbank hat den Auftrag vor der Annahme zurückgewiesen. */
export class VintedListingCatalogError extends VintedListingStorageError {
  readonly field: string | null;

  constructor(message: string | undefined) {
    const field = message ? catalogCorrectionFields[message] : undefined;
    super(
      'request_failed',
      field ? message : 'Prüfe die Angaben im Entwurf anhand der aktuellen Vinted-Auswahl.',
    );
    this.field = field ?? null;
  }
}

export function listingResponse(result: {
  data: unknown;
  error: { code?: string; message?: string } | null;
}): unknown {
  if (result.error?.code === 'PV001') throw new VintedListingCatalogError(result.error.message);
  if (result.error)
    throw new VintedListingStorageError(
      result.error.code === '40001'
        ? 'conflict'
        : result.error.code === '42501' || result.error.code === 'PGRST301'
          ? 'forbidden'
          : result.error.code === 'PGRST202'
            ? 'unavailable'
            : 'request_failed',
      result.error.code === '23505'
        ? 'Eine Vorlage mit diesem Namen gibt es bereits. Wähle einen anderen Namen.'
        : undefined,
    );
  return result.data;
}

/** Wie listingResponse, aber ein Lesefehler behauptet kein fehlgeschlagenes Speichern. */
export function listingReadResponse(
  result: Parameters<typeof listingResponse>[0],
  failureMessage: string,
): unknown {
  try {
    return listingResponse(result);
  } catch (error) {
    if (error instanceof VintedListingStorageError && error.code === 'request_failed')
      throw new VintedListingStorageError('request_failed', failureMessage);
    throw error;
  }
}
