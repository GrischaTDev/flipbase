import { computed, inject, Injectable, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { SupabaseService } from '../../core/services/supabase.service';
import type { Json } from '../../core/models/supabase.types';
import { CommunityApiService } from '../community/community-api.service';
import type { PrivacyActions, PrivacyCase } from './privacy-contracts';

export function requestError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Die Anfrage ist fehlgeschlagen. Versuche es bitte erneut.';
}

/** Für die ersten Seiten der Listen; Einzelfälle protokolliert der Server schon beim Lesen. */
export const privacyReadKey = (
  action: 'list' | 'tickets' | 'archives' | 'holds' | 'monitor',
  admin = true,
) => `privacy:${action}:${admin}`;

/** Instanz pro Seitenaufruf. Verspätete Antworten dürfen keinen Kontowechsel überleben. */
@Injectable()
export class PrivacyRequestService {
  private readonly auth = inject(AuthService);
  private readonly db = inject(SupabaseService).client;
  private readonly notifications = inject(CommunityApiService);
  private readonly operator = inject(PlatformOperatorService);
  private readonly account = this.auth.currentUser()?.id;
  readonly admin = inject(ActivatedRoute).snapshot.data['admin'] === true;
  readonly allowed = computed(
    () =>
      !!this.account &&
      this.auth.currentUser()?.id === this.account &&
      (!this.admin || this.operator.operator()),
  );
  readonly revision = signal(0);
  canErase(row: PrivacyCase) {
    return (
      this.admin &&
      this.allowed() &&
      row.subjectId !== this.account &&
      row.kind === 'erase' &&
      row.status === 'processing' &&
      !row.erasedAt
    );
  }
  refresh() {
    this.revision.update((value) => value + 1);
  }

  async request<K extends keyof PrivacyActions>(
    action: K,
    payload: PrivacyActions[K][0],
  ): Promise<PrivacyActions[K][1]> {
    const memberAction = action === 'list' || action === 'get' || action === 'create';
    if (
      !this.allowed() ||
      (!this.admin && !memberAction) ||
      (this.admin && action === 'create') ||
      ('admin' in payload && payload.admin !== this.admin)
    )
      throw new Error('Dafür fehlt dir die Berechtigung.');
    const { data, error } = await this.db.rpc('privacy_request', {
      p_action: action,
      p_payload: payload as Json,
    });
    if (!this.allowed()) throw new Error('Die Sitzung oder deine Berechtigung hat sich geändert.');
    if (error) {
      if (error.code === '42501') throw new Error('Zugriff verweigert. Prüfe deine Berechtigung.');
      if (error.code === 'P0001') throw new Error(error.message);
      throw new Error(
        'Der Server hat die Anfrage nicht bestätigt. Bitte aktualisiere die Ansicht.',
      );
    }
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Der Server hat die Anfrage nicht bestätigt.');
    if (
      ![
        'list',
        'get',
        'create',
        'tickets',
        'evidence',
        'evidence_image',
        'archives',
        'document',
        'monitor',
        'holds',
      ].includes(action) &&
      data['ok'] !== true
    )
      throw new Error('Die Änderung wurde nicht bestätigt. Bitte aktualisiere die Ansicht.');
    return data as unknown as PrivacyActions[K][1];
  }

  async markRead(id: number) {
    if (!this.allowed()) return;
    try {
      await this.notifications.markRead(this.admin ? 'privacy_admin' : 'privacy', String(id));
      await this.notifications.reload();
    } catch {
      // Die Anzeige des Falls bleibt auch bei gestörter Glockenaktualisierung verfügbar.
    }
  }
}
