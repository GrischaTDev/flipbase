import { Injectable, inject, computed } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  PLATFORM_ERROR_AREAS,
  PlatformErrorArea,
  PlatformErrorEvent,
  groupListingErrors,
  parsePlatformErrorEvents,
} from '../models/platform-error-log';

export const PLATFORM_ERROR_PAGE_SIZE = 100;

/** Liest das zentrale Fehlerprotokoll; nur für Betreiber freigegeben. */
@Injectable({ providedIn: 'root' })
export class PlatformErrorLogService {
  private readonly client = inject(SupabaseService).client;

  private readonly auth = inject(AuthService);
  readonly operatorId = computed(() => this.auth.currentUser()?.id);

  connect(
    operator: string,
    changed: (incoming: boolean) => void,
    status: (online: boolean) => void,
  ) {
    const channel = this.client
      .channel('platform:errors:all', { config: { private: true } })
      .on('broadcast', { event: 'errors_changed' }, () => changed(true))
      .subscribe((state) => status(state === 'SUBSCRIBED'));
    const reads = this.client
      .channel('platform:errors:operator:' + operator, { config: { private: true } })
      .on('broadcast', { event: 'reads_changed' }, () => changed(false))
      .subscribe();
    return () => {
      void this.client.removeChannel(channel);
      void this.client.removeChannel(reads);
    };
  }

  async markSeen(ids: number[]) {
    const { error } = await this.client.rpc('platform_error_mark_seen', { p_ids: ids });
    if (error) throw error;
  }

  async recent() {
    const rows: PlatformErrorEvent[] = [];
    for (;;) {
      const page = await this.list('all', rows.at(-1)?.id ?? null, 30);
      if (page.length && page.at(-1)?.id === rows.at(-1)?.id)
        throw new Error('Doppelter Seitenstand');
      rows.push(...page);
      const groups = groupListingErrors(rows);
      if (groups.length > 6 || page.length < 30) return groups.slice(0, 6);
    }
  }

  async summary() {
    const { data, error } = await this.client.rpc('platform_error_events_summary');
    if (error) throw error;
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Fehlende Systemübersicht');
    const areas = PLATFORM_ERROR_AREAS.filter((item) => item.area !== 'all').map((item) => {
      const entry = data[item.area];
      const counts = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
      const errors = Number(counts['errorsLastDay'] ?? 0),
        total = Number(counts['lastDay'] ?? 0);
      if (
        entry !== undefined &&
        (!Number.isSafeInteger(errors) ||
          !Number.isSafeInteger(total) ||
          total < errors ||
          errors < 0 ||
          counts['lastDay'] == null ||
          counts['errorsLastDay'] == null)
      )
        throw new Error('Ungültige Bereichszähler');
      return { ...item, errors, warnings: total - errors, total };
    });
    if (typeof data['openApplications'] !== 'number' || typeof data['openTickets'] !== 'number')
      throw new Error('Fehlende Kennzahlen');
    const history = { errors: Array<number>(24).fill(0), warnings: Array<number>(24).fill(0) };
    if (Array.isArray(data['hours']))
      for (const h of data['hours']) {
        if (!h || typeof h !== 'object' || Array.isArray(h)) continue;
        const i = 23 - Number(h['bucket']);
        if (!Number.isInteger(i) || i < 0 || i > 23) continue;
        history.errors[i] = Number(h['errors']);
        history.warnings[i] = Number(h['warnings']);
      }
    const ids = data['unseenIds'];
    const rawSubs =
      data['subscriptions'] &&
      typeof data['subscriptions'] === 'object' &&
      !Array.isArray(data['subscriptions'])
        ? (data['subscriptions'] as Record<string, unknown>)
        : null;
    const subscriptions =
      rawSubs &&
      typeof rawSubs['activeCount'] === 'number' &&
      typeof rawSubs['cancelingCount'] === 'number' &&
      typeof rawSubs['addonSeats'] === 'number' &&
      typeof rawSubs['monthlyRevenueCents'] === 'number'
        ? {
            activeCount: rawSubs['activeCount'],
            cancelingCount: rawSubs['cancelingCount'],
            addonSeats: rawSubs['addonSeats'],
            monthlyRevenueCents: rawSubs['monthlyRevenueCents'],
          }
        : null;
    return {
      areas,
      history,
      unseenIds: Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : [],
      applicationsToday:
        typeof data['applicationsToday'] === 'number' ? data['applicationsToday'] : null,
      newTickets: typeof data['newTickets'] === 'number' ? data['newTickets'] : null,
      applications: typeof data['openApplications'] === 'number' ? data['openApplications'] : null,
      tickets: typeof data['openTickets'] === 'number' ? data['openTickets'] : null,
      errors: areas.reduce((sum, area) => sum + area.errors, 0),
      warnings: areas.reduce((sum, area) => sum + area.warnings, 0),
      subscriptions,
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
    if (error) throw error;
    return parsePlatformErrorEvents(data);
  }
}
