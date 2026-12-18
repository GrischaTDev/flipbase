import { parseImageDataUri } from '../vinted-photo-background-mask/provider.ts';
import { listingTextModel } from '../_shared/listing-ai-credits.ts';
import { formatListingCopy, listingCopySchema, type ListingCopyMode } from './listing-copy.ts';
import type { AiSystemPromptTexts } from '../_shared/ai-system-prompts.ts';
import { listingSystemPrompt } from './prompts.ts';

const fields = ['title', 'description', 'category', 'brand', 'size', 'color', 'material'] as const;
const MAX_ARTICLE_NOTES_LENGTH = 1000;
const MAX_PHOTOS = 8;
const MAX_CATEGORY_CHOICES = 900;
const MAX_CATEGORY_CHOICE_LENGTH = 250;
type Field = (typeof fields)[number];
export type ListingSuggestion = Record<Field, string>;

export function readSuggestion(value: unknown): ListingSuggestion {
  if (!value || typeof value !== 'object') throw new Error('Ungültige Artikeldaten.');
  const result = {} as ListingSuggestion;
  for (const field of fields) {
    const text = (value as Record<string, unknown>)[field];
    if (
      typeof text !== 'string' ||
      text.length > (field === 'description' ? 20000 : field === 'title' ? 2000 : 160)
    )
      throw new Error('Ungültige Artikeldaten.');
    result[field] = text.trim();
  }
  return result;
}

export function readSuggestionInput(body: Record<string, unknown>) {
  const mode = body.action;
  if (mode !== 'rewrite' && mode !== 'details' && mode !== 'optimize' && mode !== 'complete')
    throw new Error('Ungültige Aktion.');
  const facts = readSuggestion(body.facts);
  const photos = body.photos;
  const hasText = Boolean(facts.title || facts.description);
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS) throw new Error('Ungültige Eingabe.');
  if (mode === 'details' && !photos.length) throw new Error('Ungültige Eingabe.');
  if (mode === 'rewrite' && (photos.length || !hasText)) throw new Error('Ungültige Eingabe.');
  if ((mode === 'complete' || mode === 'optimize') && !photos.length && !hasText)
    throw new Error('Ungültige Eingabe.');
  const images = photos.map((photo: unknown) => {
    if (
      typeof photo !== 'string' ||
      photo.length > 1_000_000 ||
      !photo.startsWith('data:image/jpeg;base64,')
    )
      throw new Error('Ungültiges Foto.');
    parseImageDataUri(photo);
    return { type: 'input_image', image_url: photo, detail: 'high' };
  });
  const condition = (body.facts as Record<string, unknown>).condition ?? '';
  if (typeof condition !== 'string' || condition.length > 160)
    throw new Error('Ungültiger Zustand.');
  const articleNotes =
    mode === 'optimize' && body.articleNotes !== undefined ? body.articleNotes : '';
  if (typeof articleNotes !== 'string' || articleNotes.length > MAX_ARTICLE_NOTES_LENGTH)
    throw new Error('Ungültige Artikelhinweise.');
  // Auswählbare Vinted-Kategorien; ältere App-Fassungen senden sie noch nicht mit.
  const categoryChoices: unknown = facts.category ? [] : (body.categoryChoices ?? []);
  if (
    !Array.isArray(categoryChoices) ||
    categoryChoices.length > MAX_CATEGORY_CHOICES ||
    categoryChoices.some(
      (choice) => typeof choice !== 'string' || choice.length > MAX_CATEGORY_CHOICE_LENGTH,
    )
  )
    throw new Error('Ungültige Kategorien.');
  return {
    categoryChoices: categoryChoices as string[],
    mode: mode as ListingCopyMode,
    promptMode: mode === 'optimize' || mode === 'rewrite' ? 'optimize' : 'complete',
    creditOperation: images.length > 0 ? ('details' as const) : ('rewrite' as const),
    facts: { ...facts, condition },
    articleNotes: articleNotes.trim(),
    images,
  } as const;
}

export function listingSuggestionRequest(
  input: ReturnType<typeof readSuggestionInput>,
  prompts?: AiSystemPromptTexts,
) {
  const instructions = listingSystemPrompt(input.promptMode, input.images.length > 0, prompts);
  const facts = {
    ...input.facts,
    ...(input.articleNotes ? { articleNotes: input.articleNotes } : {}),
    ...(input.categoryChoices.length ? { categoryChoices: input.categoryChoices } : {}),
  };
  return {
    model: listingTextModel,
    store: false,
    max_output_tokens: 3000,
    reasoning: { effort: 'low' },
    instructions,
    input: [
      {
        role: 'user',
        content: [{ type: 'input_text', text: JSON.stringify(facts) }, ...input.images] as const,
      },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'listing_suggestion',
        strict: true,
        schema: listingCopySchema,
      },
    },
  };
}

export function parseSuggestionResult(
  payload: {
    status?: string;
    output?: { type: string; content?: { type: string; text?: string }[] }[];
  },
  input: ReturnType<typeof readSuggestionInput>,
) {
  const text = payload.output
    ?.find((item) => item.type === 'message')
    ?.content?.find((part) => part.type === 'output_text')?.text;
  if (payload.status !== 'completed' || !text) throw new Error('Kein vollständiger Vorschlag.');
  const copy = formatListingCopy(JSON.parse(text), input.facts, input.mode, {
    hasPhotos: input.images.length > 0,
    articleNotes: input.articleNotes,
  });
  return { ...readSuggestion(copy), condition: copy.condition, audience: copy.audience };
}
