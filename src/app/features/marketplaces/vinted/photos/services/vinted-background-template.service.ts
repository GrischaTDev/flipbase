import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  isRelistBackgroundPattern,
  isRelistBackgroundStyle,
  noRelistBackgroundPattern,
  type RelistBackgroundTemplate,
  type RelistBackgroundTemplateInput,
} from '../models/relist-photo-background-style';

const templateFields = 'id, name, style, pattern, description';

@Injectable({ providedIn: 'root' })
export class VintedBackgroundTemplateService {
  private readonly client = inject(SupabaseService).client;

  async listTemplates(
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<readonly RelistBackgroundTemplate[]> {
    const { data, error } = await this.client
      .from('vinted_photo_background_templates')
      .select(templateFields)
      .eq('workspace_id', workspaceId)
      .order('name')
      .abortSignal(signal);
    if (error) throw new Error('Die Hintergrundvorlagen konnten nicht geladen werden.');
    return (data ?? []).flatMap(({ id, name, style, pattern, description }) =>
      isRelistBackgroundStyle(style) && isRelistBackgroundPattern(style, pattern)
        ? [{ id, name, style, pattern, description }]
        : [],
    );
  }

  async saveTemplate(
    workspaceId: string,
    input: RelistBackgroundTemplateInput,
  ): Promise<RelistBackgroundTemplate> {
    const name = input.name.trim();
    const { style, pattern } = input;
    const description = input.description.trim();
    if (!name || name.length > 80) throw new Error('Vergib einen Namen mit 1 bis 80 Zeichen.');
    if (
      !isRelistBackgroundStyle(style) ||
      !isRelistBackgroundPattern(style, pattern) ||
      description.length > 240
    ) {
      throw new Error('Prüfe Muster und Beschreibung der Hintergrundvorlage.');
    }
    if (style === 'custom' && pattern === noRelistBackgroundPattern.value && !description) {
      throw new Error('Wähle ein Muster oder ergänze eine Beschreibung.');
    }

    const { data, error } = await this.client
      .from('vinted_photo_background_templates')
      .insert({ workspace_id: workspaceId, name, style, pattern, description })
      .select('id')
      .single();
    if (error?.code === '23505') throw new Error('Der Vorlagenname ist schon vergeben.');
    if (error || !data) throw new Error('Die Hintergrundvorlage konnte nicht gespeichert werden.');
    return { id: data.id, name, style, pattern, description };
  }
}
