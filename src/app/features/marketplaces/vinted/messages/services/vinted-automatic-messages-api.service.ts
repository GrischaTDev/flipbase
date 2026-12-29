import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import type { Json } from '../../../../../core/models/supabase.types';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import {
  parseAutomaticMessageSettings,
  type AutomaticMessageSettings,
  type VintedAutomaticMessagesConfig,
} from '../models/vinted-automatic-messages';

export class AutomaticMessagesApiError extends Error {
  constructor(readonly code: string) {
    super(
      code === '40001'
        ? 'Die Daten wurden inzwischen geändert. Aktualisiere die Ansicht und prüfe Deine Einstellungen.'
        : code === '42501'
          ? 'Du hast keine Berechtigung zum Ändern der automatischen Nachrichten oder Deine Kontofreigabe ist abgelaufen.'
          : code === '22023'
            ? 'Prüfe Deine Eingaben für Texte, Zeitregeln oder Abwesenheitszeiten.'
            : 'Die Antwort konnte nicht bestätigt werden. Aktualisiere die Ansicht und versuche es erneut.',
    );
  }
}

@Injectable({ providedIn: 'root' })
export class VintedAutomaticMessagesApiService {
  private readonly client = inject(SupabaseService).client;
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);

  read(workspaceId: string, includeHistory = true): Promise<AutomaticMessageSettings> {
    return this.workspaceCache.readOnce(
      ['automaticMessages', workspaceId, includeHistory],
      async () =>
        parseAutomaticMessageSettings(
          this.unwrap(
            await this.client.rpc('marketplace_read_vinted_automation', {
              p_workspace_id: workspaceId,
              p_automation: 'automatic_messages',
              p_include_history: includeHistory,
            }),
          ),
          workspaceId,
        ),
    );
  }

  async save(
    settings: AutomaticMessageSettings,
    enabled: boolean,
    config: VintedAutomaticMessagesConfig,
  ): Promise<AutomaticMessageSettings> {
    const saved = parseAutomaticMessageSettings(
      this.unwrap(
        await this.client.rpc('marketplace_save_vinted_automation', {
          p_workspace_id: settings.workspaceId,
          p_automation: 'automatic_messages',
          p_expected_version: settings.version,
          p_enabled: enabled,
          p_config: JSON.parse(JSON.stringify(config)) as Json,
        }),
      ),
      settings.workspaceId,
    );
    this.workspaceCache.invalidateRead(['automaticMessages', settings.workspaceId, false]);
    this.workspaceCache.invalidateRead(['automaticMessages', settings.workspaceId, true]);
    return saved;
  }

  private unwrap(result: { data: unknown; error: { code?: string } | null }) {
    if (result.error) throw new AutomaticMessagesApiError(result.error.code ?? 'request_failed');
    return result.data;
  }
}
