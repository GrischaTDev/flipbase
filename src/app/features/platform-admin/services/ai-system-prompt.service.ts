import { Injectable, inject } from '@angular/core';
import type { AiSystemPromptKey } from '../../../core/config/ai-system-prompt-pages';
import { SupabaseService } from '../../../core/services/supabase.service';

export interface AiSystemPrompt {
  readonly key: AiSystemPromptKey;
  readonly defaultText: string;
  /** Betreiberfassung; null bedeutet, dass der Standardtext aus dem Code gilt. */
  readonly customText: string | null;
  readonly updatedAt: string | null;
}

export const AI_SYSTEM_PROMPT_MAX_LENGTH = 20000;

function readPrompts(value: unknown): AiSystemPrompt[] {
  const prompts = (value as { prompts?: unknown } | null)?.prompts;
  if (!Array.isArray(prompts)) throw new Error('Ungültige Systemprompts.');
  return prompts.map((entry: Record<string, unknown>) => {
    if (
      typeof entry?.['key'] !== 'string' ||
      typeof entry['defaultText'] !== 'string' ||
      (entry['customText'] !== null && typeof entry['customText'] !== 'string') ||
      (entry['updatedAt'] !== null && typeof entry['updatedAt'] !== 'string')
    )
      throw new Error('Ungültiger Systemprompt.');
    return {
      key: entry['key'] as AiSystemPromptKey,
      defaultText: entry['defaultText'],
      customText: entry['customText'] as string | null,
      updatedAt: entry['updatedAt'] as string | null,
    };
  });
}

/**
 * Systemprompts der KI-Funktionen. Die Standardtexte liefert die Edge Function
 * aus ihrem Code, Änderungen speichern die Betreiberfunktionen der Datenbank.
 */
@Injectable({ providedIn: 'root' })
export class AiSystemPromptService {
  private readonly client = inject(SupabaseService).client;

  async list(): Promise<AiSystemPrompt[]> {
    const { data, error } = await this.client.functions.invoke('vinted-listing-ai', {
      body: { action: 'system_prompts' },
    });
    if (error) throw new Error('Systemprompts nicht verfügbar.');
    return readPrompts(data);
  }

  async save(key: AiSystemPromptKey, content: string): Promise<void> {
    const { error } = await this.client.rpc('set_ai_system_prompt', {
      p_prompt_key: key,
      p_content: content,
    });
    if (error) throw new Error(error.message);
  }

  async reset(key: AiSystemPromptKey): Promise<void> {
    const { error } = await this.client.rpc('reset_ai_system_prompt', { p_prompt_key: key });
    if (error) throw new Error(error.message);
  }
}
