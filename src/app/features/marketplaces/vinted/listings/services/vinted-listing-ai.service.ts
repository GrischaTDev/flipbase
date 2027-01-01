import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedBrandSearchService } from '../../../../../core/services/vinted-brand-search.service';
import type { VintedCategory } from '../../../../../core/models/vinted-category.model';
import type { ListingImageDraft } from '../../../../../shared/components/listing-image-editor/listing-image-draft';
import { flipbaseVintedListingFields } from '../models/flipbase-vinted-listing-form';
import {
  vintedListingExtraFieldErrors,
  type VintedListingExtraField,
} from '../models/vinted-listing-catalog-fields';
import type { VintedListingContent } from '../models/vinted-listing-content';
import { VintedCategoryFieldStore } from './vinted-category-field.store';
import {
  VintedListingPhotoSourceService,
  type VintedListingPhotoScope,
} from '../../photos/services/vinted-listing-photo-source.service';

export type ListingAiMode = 'complete' | 'optimize';

type Suggestion = Record<
  'title' | 'description' | 'category' | 'brand' | 'size' | 'color' | 'material',
  string
> & { condition?: string; audience?: string; extraFields?: Record<string, string[]> };
export interface ListingAiPatch {
  title?: string;
  description?: string;
  category?: VintedCategory;
  department?: { id: number; label: string };
  brand?: { name: string; id: number };
  size?: string;
  condition?: string;
  color?: string;
  material?: string;
  extras?: { key: string; label: string; previous: string; value: string; stored: string }[];
}
export interface ListingAiSuggestion extends ListingAiPatch {
  // Beim Abwählen der Kategorie gelten wieder deren bisherige Auswahlwerte.
  currentCategory?: ListingAiPatch;
}
export interface ListingAiUsage {
  used: number;
  limit: number;
  unlimited?: boolean;
  unknown: number;
  estimatedUsd: number;
  prices: Record<string, number>;
  recent: {
    created_at: string;
    requests: number;
    unknown: number;
    operation: string;
    credits: number;
    estimated_cost_usd: number | null;
  }[];
}
export interface ListingAiInput {
  workspaceId: string;
  mode: ListingAiMode;
  textOnly?: boolean;
  extraFields?: readonly VintedListingExtraField[];
  content: VintedListingContent;
  photos: readonly ListingImageDraft[];
  photoScope: VintedListingPhotoScope | null;
  categories: readonly VintedCategory[];
  connectionId: string | null;
}
function uniqueLabel<T>(
  values: readonly T[],
  label: (value: T) => string,
  target: string,
): T | undefined {
  const normalized = target.trim().toLocaleLowerCase('de');
  if (!normalized) return;
  const matches = values.filter(
    (value) => label(value).trim().toLocaleLowerCase('de') === normalized,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

const normalizeLabel = (label: string) => label.replaceAll(',', '').trim().toLocaleLowerCase('de');

/** Ordnet KI-Werte den Vinted-Auswahlwerten zu; „M“ trifft auch „M / 38 / 10“. */
function matchingChoice(
  field: 'size' | 'condition',
  labels: readonly string[],
  target: string,
): string | undefined {
  const wanted = normalizeLabel(target);
  if (!wanted) return;
  const exact = labels.filter((label) => normalizeLabel(label) === wanted);
  const matches =
    exact.length || field !== 'size'
      ? exact
      : labels.filter((label) => label.split('/').map(normalizeLabel).includes(wanted));
  return matches.length === 1 ? matches[0] : undefined;
}

// Gängige Bezeichnungen, die in Vinteds Katalog oder in der eigenen Ersatzliste anders heißen.
const labelAliases: Readonly<Record<string, readonly string[]>> = {
  bunt: ['mehrfarbig'],
  mehrfarbig: ['bunt'],
  rosa: ['rose', 'pink'],
  rose: ['rosa'],
  pink: ['rosa'],
  bordeaux: ['burgunderrot'],
  burgunderrot: ['bordeaux', 'rot'],
  aprikose: ['apricot', 'orange'],
  apricot: ['aprikose'],
  korallenrot: ['koralle', 'rot'],
  koralle: ['korallenrot'],
  hellblau: ['blau'],
  marineblau: ['blau'],
  navy: ['marineblau'],
  dunkelblau: ['marineblau'],
  dunkelgrün: ['grün'],
  mintgrün: ['grün'],
  flieder: ['lila'],
  senffarben: ['gelb'],
  cashmere: ['kaschmir'],
  lambswool: ['wolle'],
  lammwolle: ['wolle'],
  merinowolle: ['merino', 'wolle'],
  merino: ['wolle'],
  elasthan: ['elastan'],
  elastan: ['elasthan'],
};

function matchingLabel(labels: readonly string[], target: string): string | undefined {
  // „100 % Kaschmir“ meint die Auswahl „Kaschmir“.
  const wanted = normalizeLabel(target.replace(/\d+\s*%/gu, ''));
  for (const name of [wanted, ...(labelAliases[wanted] ?? [])]) {
    const label = uniqueLabel(labels, (entry) => entry, name);
    if (label) return label;
  }
  return undefined;
}

function matchingChoices(
  labels: readonly string[],
  target: string,
  limit: number,
  replacing: boolean,
): string | undefined {
  const parts = target.split(',').filter((part) => part.trim());
  const found = parts.flatMap((part) => matchingLabel(labels, part) ?? []);
  if (replacing && (found.length !== parts.length || new Set(found).size > limit)) return;
  return [...new Set(found)].slice(0, limit).join(', ') || undefined;
}

const fashionRoots = new Set(['Modeaccessoires', 'Damen', 'Herren', 'Kinder', 'Designerartikel']);
const maxCategoryChoices = 900;

/** Der ganze Katalog wäre für eine Anfrage zu groß; Mode deckt fast alle Inserate ab. */
function categoryChoices(
  categories: readonly VintedCategory[],
  currentId: number | null,
): string[] {
  const current = categories.find((category) => category.id === currentId);
  const related = current
    ? categories.filter((category) => category.parentId === current.parentId)
    : [];
  const fashion = categories.filter((category) =>
    fashionRoots.has(category.path.split(' > ', 1)[0]),
  );
  return [...new Set([...related, ...(fashion.length ? fashion : categories)])]
    .slice(0, maxCategoryChoices)
    .map((category) => category.path);
}

function extraLabel(field: VintedListingExtraField, stored: string): string {
  if (field.kind === 'text') return stored;
  return stored
    .split(',')
    .map((id) => field.options.find((option) => String(option.id) === id)?.label ?? id)
    .join(', ');
}

function extraCorrections(
  fields: readonly VintedListingExtraField[],
  content: VintedListingContent,
  suggestion: Suggestion,
) {
  return fields.flatMap((field) => {
    const { key, label } = field;
    const values = suggestion.extraFields?.[key];
    if (!values?.length || values.some((value) => !value.trim())) return [];
    const stored =
      field.kind === 'choice'
        ? values
            .map((value) => uniqueLabel(field.options, (option) => option.label, value)?.id)
            .join(',')
        : values.length === 1
          ? values[0].trim()
          : '';
    const previous = content.attributes[key] ?? '';
    if (
      !stored ||
      stored === previous ||
      vintedListingExtraFieldErrors([field], { [key]: stored })[key]
    )
      return [];
    return [
      {
        key,
        label,
        previous: extraLabel(field, previous),
        value: extraLabel(field, stored),
        stored,
      },
    ];
  });
}

const maxPhotos = 8;
const photoEdge = 1600;
// Für Kategorien, Artikelangaben und Zusatzfelder Platz im 5,1-MB-Anfragelimit lassen.
const reviewPhotoBudget = 4_400_000;

/** Etiketten werden meist zuletzt fotografiert; bei vielen Fotos zählen Anfang und Ende. */
function photosForAi<T>(photos: readonly T[]): readonly T[] {
  if (photos.length <= maxPhotos) return photos;
  return [...photos.slice(0, maxPhotos / 2), ...photos.slice(-maxPhotos / 2)];
}

async function photoDataUrl(photo: Blob, maxLength: number) {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    let edge = photoEdge;
    for (;;) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Das Foto konnte nicht vorbereitet werden.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.82);
      if (url.length <= maxLength) return url;
      if (edge < 320) throw new Error('Das Foto ist zu groß für die KI-Prüfung.');
      edge = Math.round(edge * 0.8);
    }
  } finally {
    bitmap.close();
  }
}

@Injectable()
export class VintedListingAiService {
  private readonly database = inject(SupabaseService);
  private readonly sources = inject(VintedListingPhotoSourceService);
  private readonly brands = inject(VintedBrandSearchService);
  private readonly categoryFields = inject(VintedCategoryFieldStore);

  usage(workspaceId: string) {
    return this.request<ListingAiUsage>({ action: 'usage', workspaceId });
  }

  async suggest(
    input: ListingAiInput,
    signal: AbortSignal,
    articleNotes?: string,
  ): Promise<ListingAiSuggestion> {
    const { content, workspaceId, mode } = input;
    const reviewDetails = mode === 'optimize' && !input.textOnly;
    const photos: string[] = [];
    if (!input.textOnly && input.photos.length) {
      const images = reviewDetails ? input.photos : photosForAi(input.photos);
      const maxLength = reviewDetails
        ? Math.min(600_000, Math.floor(reviewPhotoBudget / images.length))
        : 600_000;
      for (const image of images) {
        signal.throwIfAborted();
        const original = await this.sources.read(
          image.originalFile ??
            (image.crop ? null : image.file) ??
            image.originalPreviewUrl ??
            image.previewUrl,
          input.photoScope,
        );
        photos.push(await photoDataUrl(original, maxLength));
      }
    }
    const facts = {
      title: content.title,
      description: content.description,
      category: content.categoryLabel,
      brand: content.brandLabel,
      size: content.sizeLabel,
      color: content.colorLabels.join(', '),
      material: content.materialLabels.join(', '),
      condition: content.conditionLabel,
      ...(reviewDetails
        ? { audience: content.attributes['accessory_department_label'] ?? '' }
        : {}),
    };
    signal.throwIfAborted();
    const { suggestion } = await this.request<{ suggestion: Suggestion }>(
      {
        action: mode,
        requestId: crypto.randomUUID(),
        workspaceId,
        facts,
        photos,
        ...(reviewDetails
          ? {
              reviewDetails,
              extraFields: input.extraFields?.map((field) => ({
                key: field.key,
                label:
                  field.kind === 'text' && field.unit
                    ? `${field.label} (${field.unit})`
                    : field.label,
                value: extraLabel(field, content.attributes[field.key] ?? ''),
                ...(field.kind === 'choice'
                  ? { choices: field.options.map((option) => option.label) }
                  : {}),
              })),
            }
          : {}),
        ...(!input.textOnly && (reviewDetails || !content.categoryId) && input.categories.length
          ? { categoryChoices: categoryChoices(input.categories, content.categoryId) }
          : {}),
        ...(mode === 'optimize' && articleNotes ? { articleNotes } : {}),
      },
      signal,
    );
    signal.throwIfAborted();
    const patch: ListingAiSuggestion = {};
    for (const field of ['title', 'description'] as const) {
      if (suggestion[field] && suggestion[field] !== content[field])
        patch[field] = suggestion[field];
    }
    if (input.textOnly) return patch;
    const category =
      (reviewDetails || !content.categoryId) && suggestion.category
        ? (uniqueLabel(input.categories, (c) => c.path, suggestion.category) ??
          uniqueLabel(input.categories, (c) => c.title, suggestion.category))
        : undefined;
    if (category && category.id !== content.categoryId) patch.category = category;
    let brand: ListingAiPatch['brand'];
    if (
      (reviewDetails || !content.brandLabel) &&
      suggestion.brand &&
      normalizeLabel(suggestion.brand) !== normalizeLabel(content.brandLabel)
    ) {
      const brands = await this.brands.search(suggestion.brand, workspaceId).catch(() => []);
      brand = uniqueLabel(brands, (b) => b.name, suggestion.brand);
      signal.throwIfAborted();
    }
    const details = async (target?: VintedCategory): Promise<ListingAiPatch> => {
      const categoryId = target?.id ?? content.categoryId;
      const stored = categoryId
        ? await this.categoryFields.load(input.connectionId, categoryId)
        : null;
      signal.throwIfAborted();
      const schema = categoryId
        ? flipbaseVintedListingFields(
            categoryId,
            target?.path ?? content.categoryLabel,
            target ? undefined : content,
            stored,
          )
        : null;
      const result: ListingAiPatch = {};
      if (brand && (!schema || schema.fields.some((f) => f.field === 'brand')))
        result.brand = brand;
      const choices = (field: string) =>
        schema?.fields.find((f) => f.field === field)?.choices.filter((c) => !c.disabled) ?? [];
      if ((reviewDetails || !content.attributes['accessory_department']) && suggestion.audience) {
        const audience =
          suggestion.audience === 'Unisex' && !content.attributes['accessory_department']
            ? 'Damen'
            : suggestion.audience;
        const department = uniqueLabel(
          choices('accessory_department'),
          (choice) => choice.label,
          audience,
        );
        if (department?.id && String(department.id) !== content.attributes['accessory_department'])
          result.department = { id: department.id, label: department.label };
      }
      for (const field of ['size', 'condition', 'color', 'material'] as const) {
        const current = facts[field];
        if (current && !reviewDetails) continue;
        const labels = choices(field).map((choice) => choice.label);
        const value = suggestion[field] ?? '';
        const match =
          field === 'size' || field === 'condition'
            ? matchingChoice(field, labels, value)
            : matchingChoices(labels, value, field === 'color' ? 2 : 3, !!current);
        if (match && normalizeLabel(match) !== normalizeLabel(current)) result[field] = match;
      }
      if (reviewDetails && input.extraFields?.length) {
        const extras = extraCorrections(
          target ? this.categoryFields.extraFields(categoryId) : input.extraFields,
          content,
          suggestion,
        );
        if (extras.length) result.extras = extras;
      }
      return result;
    };
    if (patch.category && reviewDetails) patch.currentCategory = await details();
    return { ...patch, ...(await details(patch.category)) };
  }

  private async request<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const { data, error } = await this.database.client.functions.invoke<T>('vinted-listing-ai', {
      body,
      signal,
      timeout: 75000,
    });
    if (error || !data) {
      const details =
        error?.context instanceof Response
          ? await error.context
              .clone()
              .json()
              .catch(() => null)
          : null;
      if (details?.error === 'credit_limit')
        throw new Error('Deine KI-Credits reichen für diese Aktion nicht aus.');
      if (details?.error === 'not_configured')
        throw new Error('Der OpenAI-Zugang für Inserate ist noch nicht eingerichtet.');
      throw new Error(
        body['action'] === 'usage'
          ? 'Der KI-Verbrauch konnte nicht geladen werden.'
          : 'Der KI-Vorschlag konnte nicht erstellt werden.',
      );
    }
    return data;
  }
}
