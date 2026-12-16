import { defaultAiSystemPrompts, type AiSystemPromptTexts } from '../_shared/ai-system-prompts.ts';

export type ListingAiPromptMode = 'complete' | 'optimize';

export function listingSystemPrompt(
  mode: ListingAiPromptMode,
  hasPhotos: boolean,
  prompts: AiSystemPromptTexts = defaultAiSystemPrompts,
): string {
  const task = mode === 'optimize' ? prompts.listing_optimize : prompts.listing_complete;
  const base = `${prompts.listing_core}\n${task}`;
  if (hasPhotos) return base;
  return mode === 'optimize'
    ? `${base}\nEs wurden keine Fotos übergeben; arbeite ausschließlich auf Basis der gelieferten Artikeldaten.`
    : `${base}\nEs wurden keine Fotos übergeben; vervollständige das Inserat ausschließlich aus den vorhandenen Text- und Feldangaben ohne fehlende Fakten zu erfinden.`;
}
