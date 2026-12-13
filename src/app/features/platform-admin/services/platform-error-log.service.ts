import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  PLATFORM_ERROR_AREAS,
  PlatformErrorArea,
  PlatformErrorEvent,
  parsePlatformErrorEvents,
} from '../models/platform-error-log';

export const PLATFORM_ERROR_PAGE_SIZE = 100;

/** Liest das zentrale Fehlerprotokoll; nur für Betreiber freigegeben. */
@Injectable({ providedIn: 'root' })
export class PlatformErrorLogService {
  private readonly client = inject(SupabaseService).client;

  async summary() {
    const { data, error } = await this.client.rpc('platform_error_events_summary');
    if (error || !data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Fehlende Systemübersicht');
    const areas = PLATFORM_ERROR_AREAS.filter((item) => item.area !== 'all').map((item) => {
      const entry = data[item.area];
      const counts = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
      const errors = Number(counts['errorsLastDay'] ?? 0);
      return { ...item, errors, warnings: Number(counts['lastDay'] ?? 0) - errors };
    });
    return {
      areas,
      applications: typeof data['openApplications'] === 'number' ? data['openApplications'] : null,
      tickets: typeof data['openTickets'] === 'number' ? data['openTickets'] : null,
      errors: areas.reduce((sum, area) => sum + area.errors, 0),
      warnings: areas.reduce((sum, area) => sum + area.warnings, 0),
    };
  }

  async list(
    area: PlatformErrorArea,
    beforeId: number | null = null,
    limit = PLATFORM_ERROR_PAGE_SIZE,
  ): Promise<PlatformErrorEvent[]> {
    const { data, error } = await this.client.rpc('platform_error_events_list', {
      p_area: area,
      p_before_id: beforeId ?? undefined,
      p_limit: limit,
    });
    if (error) throw new Error(error.message);
    return parsePlatformErrorEvents(data);
  }
}
