import { actionRecord, actionUuid } from './supabase-marketplace-account-action-store.ts';
import {
  parseVintedListingCategoryFields,
  parseVintedListingEditContent,
} from './vinted-listing-contracts.ts';
import {
  parseVintedListingPhotoArrangement,
  parseVintedListingPhotoEdit,
  sameVintedListingPhotos,
} from './vinted-browser-listing-photo-order.ts';
import {
  parseVintedProfileChanges,
  parseVintedProfileDetails,
} from './vinted-profile-contracts.ts';

// Eigene Datei, weil auch der E2E-Server gespeicherte Kontoaktionen hiermit prüft. So zieht
// der Browsertest nicht den gesamten Aktionsablauf samt Browser- und Abrufcode mit.
export function text(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit) throw new Error('Ungültiger Auftragstext');
  return value;
}
export function price(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 99_999_999)
    throw new Error('Ungültiger Preis');
  return value;
}
export function editFields(input: unknown) {
  const fields = actionRecord(input);
  const title = text(fields.title, 120).trim(),
    description = text(fields.description, 2000),
    value = text(fields.price, 10);
  if (
    !title ||
    !/^\d{1,6}(?:[,.]\d{1,2})?$/.test(value) ||
    Number(value.replace(',', '.')) <= 0 ||
    Object.keys(fields).some((key) => !['title', 'description', 'price'].includes(key))
  )
    throw new Error('Ungültige Inseratfelder');
  return { title, description, price: value };
}

function localPhotoKey(key: unknown): key is string {
  return typeof key === 'string' && /^fb:[1-9][0-9]{0,18}$/.test(key);
}

export function isLocalPhotoList(input: unknown): input is readonly string[] {
  return (
    Array.isArray(input) &&
    input.length >= 1 &&
    input.length <= 20 &&
    input.every(localPhotoKey) &&
    new Set(input).size === input.length
  );
}

function validateLocalPhotoEdit(input: unknown, snapshot: readonly string[]): void {
  const edit = actionRecord(input);
  const { base, desired } = edit;
  const changes =
    edit.replacements === undefined ? [] : Object.entries(actionRecord(edit.replacements));
  const files = [
    ...changes.map(([, next]) => next),
    // Ein Schlüssel außerhalb der bisherigen Fotos ist die Datei eines zusätzlichen Fotos.
    ...(isLocalPhotoList(base) && isLocalPhotoList(desired)
      ? desired.filter((key) => !base.includes(key))
      : []),
  ];
  if (
    Object.keys(edit).some((key) => !['base', 'desired', 'replacements'].includes(key)) ||
    !isLocalPhotoList(base) ||
    !sameVintedListingPhotos(base, snapshot) ||
    !isLocalPhotoList(desired) ||
    (changes.length === 0 &&
      (edit.replacements !== undefined || sameVintedListingPhotos(base, desired))) ||
    changes.some(
      ([key, next]) =>
        !desired.includes(key) ||
        !base.includes(key) ||
        !localPhotoKey(next) ||
        base.includes(next),
    ) ||
    new Set(files).size !== files.length
  )
    throw new Error('Ungültige lokale Fotoänderung');
}

function normalizeListingEditSnapshot(input: unknown): Record<string, unknown> | null {
  if (input === null) return null;
  const snapshot = actionRecord(input);
  const { aiPhoto, ...content } = actionRecord(snapshot.content);
  const { aiPhoto: legacySchemaAiPhoto, ...schema } = actionRecord(snapshot.schema);
  const { flipbaseListingForm, ...attributes } = actionRecord(content.attributes);
  if (
    (aiPhoto !== undefined && typeof aiPhoto !== 'boolean') ||
    (flipbaseListingForm !== undefined && flipbaseListingForm !== '1')
  )
    throw new Error('Ungültiger gespeicherter Inseratstand');
  // Bereits geöffnete Formulare können das alte Format senden. Der Auftrag speichert keine Kennzeichnung.
  const providerContent = parseVintedListingEditContent({ ...content, attributes });
  parseVintedListingCategoryFields(
    { ...schema, aiPhoto: legacySchemaAiPhoto ?? null },
    providerContent.categoryId!,
  );
  if (!isLocalPhotoList(snapshot.photoUrls))
    parseVintedListingPhotoArrangement({ base: snapshot.photoUrls, desired: snapshot.photoUrls });
  return { content: providerContent, schema, photoUrls: snapshot.photoUrls };
}

export function validateAccountActionPayload(
  kind: string,
  input: unknown,
): Record<string, unknown> {
  const payload = actionRecord(input);
  const keys: Record<string, readonly string[]> = {
    price_save: ['entryId', 'expectedPriceCents', 'priceCents'],
    listing_delete: ['entryId'],
    listing_edit_read: ['entryId'],
    listing_content_read: ['entryId', 'saleItemId'],
    listing_state_read: ['entryId'],
    listing_edit_save: ['entryId', 'fields'],
    listing_content_save: ['entryId', 'base', 'content', 'photos'],
    listing_edit_intent: ['entryId', 'intent'],
    listing_category_read: ['categoryId', 'categoryLabel'],
    conversations_read: ['conversationId'],
    shipping_label_request: ['saleId', 'automation', 'shipmentId'],
    profile_details_read: [],
    profile_edit_read: [],
    profile_details_save: ['changes', 'expected'],
    profile_edit_save: ['about', 'expectedAbout'],
    profile_cities_read: ['query'],
  };
  const allowed = keys[kind];
  if (!allowed || Object.keys(payload).some((key) => !allowed.includes(key)))
    throw new Error('Ungültige Kontoaktion');
  if ((kind.startsWith('listing_') && kind !== 'listing_category_read') || kind === 'price_save')
    actionUuid(payload.entryId);
  if (
    kind === 'listing_content_read' &&
    payload.saleItemId !== undefined &&
    (typeof payload.saleItemId !== 'string' || !/^[1-9][0-9]{0,31}$/.test(payload.saleItemId))
  )
    throw new Error('Ungültiger Verkaufsartikel');
  if (kind === 'conversations_read') actionUuid(payload.conversationId);
  if (kind === 'shipping_label_request') {
    actionUuid(payload.saleId);
    if (
      ('automation' in payload || 'shipmentId' in payload) &&
      (!['fetch', 'order', 'retry'].includes(text(payload.automation, 10)) ||
        !/^[1-9][0-9]{0,31}$/.test(text(payload.shipmentId, 32)))
    )
      throw new Error('Ungültiger Versandauftrag');
  }
  if (kind === 'price_save') {
    price(payload.expectedPriceCents);
    price(payload.priceCents);
  }
  if (kind === 'listing_edit_save') editFields(payload.fields);
  if (kind === 'listing_content_save') {
    parseVintedListingEditContent(payload.base);
    parseVintedListingEditContent(payload.content);
    if (payload.photos !== undefined) parseVintedListingPhotoArrangement(payload.photos);
  }
  if (kind === 'listing_edit_intent') {
    const intent = actionRecord(payload.intent);
    if (
      Object.keys(intent).some(
        (key) =>
          !['base', 'fields', 'initialFields', 'categoryEdit', 'extras', 'photos'].includes(key),
      )
    )
      throw new Error('Ungültige Bearbeitung');
    const fieldNames = [
      'title',
      'description',
      'price',
      // Die Kategorieänderung wird über categoryEdit aufgelöst. Das Formular übermittelt auch seine Auswahl.
      'categoryId',
      'brand',
      'size',
      'condition',
      'package',
      'color',
      'material',
      'accessory_department',
    ];
    const fields = actionRecord(intent.fields);
    const initial = intent.initialFields === null ? null : actionRecord(intent.initialFields);
    for (const values of initial ? [fields, initial] : [fields])
      if (
        Object.entries(values).some(
          ([name, value]) =>
            !fieldNames.includes(name) ||
            typeof value !== 'string' ||
            value.length >
              (values === initial && (name === 'title' || name === 'description')
                ? 20_000
                : 2000) ||
            (name === 'categoryId' && value !== '' && !/^[1-9][0-9]{0,15}$/.test(value)),
        )
      )
        throw new Error('Ungültige Bearbeitungsfelder');
    editFields({ title: fields.title, description: fields.description, price: fields.price });
    const base = normalizeListingEditSnapshot(intent.base);
    const categoryEdit = normalizeListingEditSnapshot(intent.categoryEdit);
    if (intent.photos !== null) {
      if (isLocalPhotoList(base?.photoUrls)) validateLocalPhotoEdit(intent.photos, base.photoUrls);
      else parseVintedListingPhotoEdit(intent.photos);
    }
    if (intent.extras !== null) {
      const extras = actionRecord(intent.extras);
      if (
        !Number.isSafeInteger(extras.categoryId) ||
        Number(extras.categoryId) < 1 ||
        Object.entries(actionRecord(extras.values)).some(
          ([key, value]) => key.length > 120 || typeof value !== 'string' || value.length > 2000,
        )
      )
        throw new Error('Ungültige Zusatzfelder');
    }
    return { ...payload, intent: { ...intent, base, categoryEdit } };
  }
  if (kind === 'listing_category_read') {
    if (
      !Number.isSafeInteger(payload.categoryId) ||
      Number(payload.categoryId) < 1 ||
      Number(payload.categoryId) > 2147483647
    )
      throw new Error('Ungültige Kategorie');
    if (payload.categoryLabel !== undefined && !text(payload.categoryLabel, 2000).trim())
      throw new Error('Ungültige Kategorie');
  }
  if (kind === 'profile_details_save') {
    parseVintedProfileChanges(payload.changes);
    parseVintedProfileDetails(payload.expected);
  }
  if (kind === 'profile_edit_save') {
    text(payload.about, 2000);
    if (payload.expectedAbout !== undefined) text(payload.expectedAbout, 2000);
  }
  if (kind === 'profile_cities_read' && text(payload.query, 80).trim().length < 2)
    throw new Error('Ungültige Stadtsuche');
  return payload;
}
