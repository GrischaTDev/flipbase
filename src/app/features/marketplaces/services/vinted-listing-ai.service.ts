import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { VintedBrandSearchService } from '../../../core/services/vinted-brand-search.service';
import type { VintedCategory } from '../../../core/models/vinted-category.model';
import type { ListingImageDraft } from '../../../shared/components/listing-image-editor/listing-image-draft';
import { flipbaseVintedListingFields } from '../models/flipbase-vinted-listing-form';
import type { VintedListingContent } from '../models/vinted-listing-content';
import { VintedCategoryFieldStore } from './vinted-category-field.store';
import {
  VintedListingPhotoSourceService,
  type VintedListingPhotoScope,
} from './vinted-listing-photo-source.service';

export type ListingAiMode = 'complete' | 'optimize';

type Suggestion = Record<
  'title' | 'description' | 'category' | 'brand' | 'size' | 'color' | 'material',
  string
> & { condition?: string };
export interface ListingAiPatch {
  title?: string;
  description?: string;
  category?: VintedCategory;
  brand?: { name: string; id: number };
  size?: string;
  condition?: string;
  color?: string;
  material?: string;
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

function matchingChoices(
  labels: readonly string[],
  target: string,
  limit: number,
): string | undefined {
  const found = target
    .split(',')
    .flatMap((part) => uniqueLabel(labels, (label) => label, part) ?? []);
  return [...new Set(found)].slice(0, limit).join(', ') || undefined;
}

const fashionRoots = new Set(['Damen', 'Herren', 'Kinder', 'Designerartikel']);
const maxCategoryChoices = 900;

/** Der ganze Katalog wäre für eine Anfrage zu groß; Mode deckt fast alle Inserate ab. */
function categoryChoices(categories: readonly VintedCategory[]): string[] {
  const fashion = categories.filter((category) =>
    fashionRoots.has(category.path.split(' > ', 1)[0]),
  );
  return (fashion.length ? fashion : categories)
    .slice(0, maxCategoryChoices)
    .map((category) => category.path);
}

function hasMissingAttributes(content: VintedListingContent): boolean {
  return (
    !content.categoryId ||
    !content.brandLabel.trim() ||
    !content.sizeLabel.trim() ||
    !content.conditionLabel.trim() ||
    !content.colorLabels.length ||
    !content.materialLabels.length
  );
}

async function photoDataUrl(photo: Blob) {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Das Foto konnte nicht vorbereitet werden.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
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
  ): Promise<ListingAiPatch> {
    const { content, workspaceId, mode } = input;
    const includePhotos =
      !input.textOnly &&
      input.photos.length > 0 &&
      (mode === 'complete' || hasMissingAttributes(content));
    const photos: string[] = [];
    if (includePhotos) {
      for (const image of input.photos.slice(0, 5)) {
        signal.throwIfAborted();
        const original = await this.sources.read(
          image.originalFile ??
            (image.crop ? null : image.file) ??
            image.originalPreviewUrl ??
            image.previewUrl,
          input.photoScope,
        );
        photos.push(await photoDataUrl(original));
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
    };
    signal.throwIfAborted();
    const { suggestion } = await this.request<{ suggestion: Suggestion }>(
      {
        action: mode,
        requestId: crypto.randomUUID(),
        workspaceId,
        facts,
        photos,
        ...(!input.textOnly && !content.categoryId && input.categories.length
          ? { categoryChoices: categoryChoices(input.categories) }
          : {}),
        ...(mode === 'optimize' && articleNotes ? { articleNotes } : {}),
      },
      signal,
    );
    signal.throwIfAborted();
    const patch: ListingAiPatch = {};
    for (const field of ['title', 'description'] as const) {
      if (suggestion[field] && suggestion[field] !== content[field])
        patch[field] = suggestion[field];
    }
    if (input.textOnly) return patch;
    if (!content.categoryId)
      patch.category =
        uniqueLabel(input.categories, (c) => c.path, suggestion.category) ??
        uniqueLabel(input.categories, (c) => c.title, suggestion.category);
    const categoryId = content.categoryId ?? patch.category?.id;
    const stored = categoryId
      ? await this.categoryFields.load(input.connectionId, categoryId)
      : null;
    const schema = categoryId
      ? flipbaseVintedListingFields(
          categoryId,
          patch.category?.path ?? content.categoryLabel,
          content,
          stored,
        )
      : null;
    if (
      !content.brandLabel &&
      suggestion.brand &&
      (!schema || schema.fields.some((f) => f.field === 'brand'))
    ) {
      const brands = await this.brands.search(suggestion.brand, workspaceId).catch(() => []);
      patch.brand = uniqueLabel(brands, (b) => b.name, suggestion.brand);
    }
    const choices = (field: 'size' | 'condition' | 'color' | 'material') =>
      schema?.fields
        .find((f) => f.field === field)
        ?.choices.filter((c) => !c.disabled)
        .map((c) => c.label) ?? [];
    for (const field of ['size', 'condition'] as const) {
      const match = facts[field]
        ? undefined
        : matchingChoice(field, choices(field), suggestion[field] ?? '');
      if (match) patch[field] = match;
    }
    // Vinted erlaubt zwei Farben und drei Materialien.
    for (const [field, limit] of [
      ['color', 2],
      ['material', 3],
    ] as const) {
      const match = facts[field]
        ? undefined
        : matchingChoices(choices(field), suggestion[field], limit);
      if (match) patch[field] = match;
    }
    return patch;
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
