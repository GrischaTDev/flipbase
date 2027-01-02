/**
 * KI-Systemprompts der Administration. Liegt in core, weil das Admin-Seitenmenü
 * daraus seine Unterpunkte unter „Systemprompts“ bildet. Die Schlüssel entsprechen
 * supabase/functions/_shared/ai-system-prompts.ts.
 */
export type AiSystemPromptKey =
  | 'listing_core'
  | 'listing_complete'
  | 'listing_optimize'
  | 'photo_foreground_cutout'
  | 'photo_background_generate'
  | 'photo_background_reference'
  | 'photo_background_replace'
  | 'photo_tryon_fidelity'
  | 'photo_studio_light';

export interface AiSystemPromptPage {
  readonly key: AiSystemPromptKey;
  /** Adressteil unter /admin/system-prompts/. */
  readonly slug: string;
  readonly label: string;
}

/** Reihenfolge entspricht dem Seitenmenü unter „Systemprompts“. */
export const AI_SYSTEM_PROMPT_PAGES: readonly AiSystemPromptPage[] = [
  { key: 'listing_core', slug: 'listing-rules', label: 'Inserat-Grundregeln' },
  { key: 'listing_complete', slug: 'listing-complete', label: 'Inserat vervollständigen' },
  { key: 'listing_optimize', slug: 'listing-optimize', label: 'Inserat optimieren' },
  { key: 'photo_foreground_cutout', slug: 'photo-cutout', label: 'Artikel freistellen' },
  { key: 'photo_background_generate', slug: 'photo-background', label: 'Hintergrund erzeugen' },
  {
    key: 'photo_background_reference',
    slug: 'photo-background-reference',
    label: 'Hintergrund nach Titelbild',
  },
  { key: 'photo_background_replace', slug: 'photo-background-mask', label: 'Hintergrund ersetzen' },
  { key: 'photo_tryon_fidelity', slug: 'photo-tryon', label: 'Anprobe' },
  { key: 'photo_studio_light', slug: 'photo-studio-light', label: 'Studiolicht' },
];

export function aiSystemPromptPageBySlug(slug: string | null): AiSystemPromptPage | null {
  return AI_SYSTEM_PROMPT_PAGES.find((page) => page.slug === slug) ?? null;
}
