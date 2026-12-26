import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { clearLastOverviews } from '../utils/last-overview-storage';

export interface WorkspaceAccess {
  workspace_id: string;
  member_role?: string;
  owner_name?: string;
  workspace_name?: string;
  archived?: boolean;
  permissions?: string[];
  role_name?: string | null;
  access_status: string;
  ends_at: string | null;
  server_time: string;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceAccessService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly rows = signal<readonly WorkspaceAccess[]>([]);
  readonly access = computed(() =>
    this.verifiedUserId() === this.auth.currentUser()?.id ? this.rows() : [],
  );
  readonly error = signal<string | null>(null);
  readonly verifiedUserId = signal<string | null>(null);
  readonly serverOffset = signal(0);
  // Ein abgelaufener Zugang kann nur den Weg zur Buchung öffnen, nie die Geschäftsdaten.
  readonly expired = computed(() => {
    const rows = this.access();
    return (
      !this.error() &&
      this.verifiedUserId() === this.auth.currentUser()?.id &&
      rows.length > 0 &&
      rows.every((row) => row.access_status === 'expired' || row.access_status === 'ended')
    );
  });
  readonly pending = computed(
    () =>
      !this.error() &&
      !this.hasActiveAccess() &&
      this.access().some((row) => row.access_status === 'pending'),
  );
  readonly hasActiveAccess = computed(
    () =>
      !this.error() &&
      this.verifiedUserId() === this.auth.currentUser()?.id &&
      this.access().some((row) => row.access_status === 'active'),
  );
  private channels: RealtimeChannel[] = [];
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private userId: string | null = null;
  private accountId: string | null = null;
  private latestRefresh: Promise<readonly WorkspaceAccess[]> | null = null;
  private generation = 0;

  constructor() {
    effect(() => {
      const id = this.auth.currentUser()?.id ?? null;
      if (id !== this.userId) {
        this.userId = id;
        this.generation++;
        this.clear();
        if (id) void this.refresh().catch(() => undefined);
      }
    });
    const resume = () => {
      if (this.userId && document.visibilityState === 'visible')
        void this.refresh().catch(() => undefined);
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resume);
    this.destroyRef.onDestroy(() => {
      this.generation++;
      this.clear();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', resume);
    });
  }

  /** Bei einem bestätigten Entzug muss die offene Geschäftsseite geschlossen werden. */
  trackAccount(workspaceId: string): void {
    if (
      this.access().some(
        (row) => row.workspace_id === workspaceId && row.access_status === 'active',
      )
    )
      this.accountId = workspaceId;
  }

  private checking = false;
  private checkedNavigation: number | null = null;

  async refresh(reason?: 'navigation'): Promise<readonly WorkspaceAccess[]> {
    const userId = this.auth.currentUser()?.id ?? null;
    if (userId !== this.userId) {
      this.userId = userId;
      this.generation++;
      this.clear();
    }
    if (!userId) return [];
    // Eltern- und Kindroute prüfen denselben Seitenwechsel nacheinander. Erst der nächste
    // Seitenwechsel fragt erneut. Broadcasts und Rechteänderungen überholen ältere Prüfungen.
    // Hinter dem gespeicherten Stand der Übersicht ist der Seitenwechsel dann schon beendet.
    const navigation =
      this.router.currentNavigation?.()?.id ?? this.router.lastSuccessfulNavigation?.()?.id ?? null;
    if (
      reason === 'navigation' &&
      this.latestRefresh &&
      (this.checking ||
        (navigation !== null && navigation === this.checkedNavigation && !this.error()))
    )
      return this.latestRefresh;
    this.checkedNavigation = navigation;
    const request = this.checkAccess(userId, ++this.generation);
    this.latestRefresh = request;
    this.checking = true;
    try {
      return await request;
    } finally {
      if (request === this.latestRefresh) this.checking = false;
    }
  }

  private async checkAccess(
    userId: string,
    generation: number,
  ): Promise<readonly WorkspaceAccess[]> {
    let rows: readonly WorkspaceAccess[];
    try {
      const { data, error } = await this.supabase.client.rpc('list_my_workspace_access');
      if (error) throw error;
      rows = data ?? [];
    } catch {
      if (this.userId !== userId || this.auth.currentUser()?.id !== userId) return [];
      if (generation !== this.generation) return this.latestRefresh ?? [];
      const message = 'Der Zugang konnte nicht geprüft werden. Bitte versuche es erneut.';
      this.error.set(message);
      if (this.timeout) clearTimeout(this.timeout);
      if (this.userId)
        this.timeout = setTimeout(() => void this.refresh().catch(() => undefined), 5000);
      // Ein Prüfungsfehler bestätigt kein Beta-Ende. Guards bleiben über die Ausnahme gesperrt.
      throw new Error(message);
    }
    if (this.userId !== userId || this.auth.currentUser()?.id !== userId) return [];
    if (generation !== this.generation) return this.latestRefresh ?? [];
    this.error.set(null);
    this.verifiedUserId.set(userId);
    if (rows[0]) this.serverOffset.set(Date.parse(rows[0].server_time) - Date.now());
    const previous = this.rows().find((row) => row.workspace_id === this.accountId);
    this.rows.set(rows);
    const active = rows.find(
      (row) => row.workspace_id === this.accountId && row.access_status === 'active',
    );
    if (
      previous?.member_role &&
      active &&
      (active.member_role !== previous.member_role ||
        active.permissions?.join() !== previous.permissions?.join())
    ) {
      // Auch bereits geöffnete Detailseiten und Dialoge verlieren die alten Rechte.
      clearLastOverviews();
      window.location.replace('/');
    }
    if (this.timeout) clearTimeout(this.timeout);
    // Serverzeit als Bezug verwenden; regelmäßige Prüfung fängt verlorene Broadcasts ab.
    const delays = rows
      .filter((row) => row.access_status === 'active' && row.ends_at)
      .map((row) => new Date(row.ends_at!).getTime() - new Date(row.server_time).getTime());
    const delay = Math.max(100, Math.min(30000, ...delays.filter((value) => value > 0)));
    if (this.userId)
      this.timeout = setTimeout(() => void this.refresh().catch(() => undefined), delay);
    const invitationTopic = `user:${userId}:team_invitations`;
    const topics = [invitationTopic, ...rows.map((row) => `workspace:${row.workspace_id}:access`)];
    if (
      topics.join('|') !==
      this.channels.map((channel) => channel.topic.replace(/^realtime:/u, '')).join('|')
    ) {
      for (const channel of this.channels) void this.supabase.client.removeChannel(channel);
      this.channels = topics.map((topic) =>
        this.supabase.client
          .channel(topic, { config: { private: true } })
          .on(
            'broadcast',
            {
              event:
                topic === invitationTopic ? 'team_invitations_changed' : 'workspace_access_changed',
            },
            () => {
              if (this.userId === userId) void this.refresh().catch(() => undefined);
            },
          )
          .subscribe(),
      );
    }
    if (
      this.accountId &&
      !rows.some((row) => row.workspace_id === this.accountId && row.access_status === 'active')
    ) {
      this.accountId = null;
      clearLastOverviews();
      if (/^\/(?:support|team)(?:\/|\?|$)/.test(this.router.url)) return rows;
      if (/^\/community\//.test(this.router.url)) {
        void this.router.navigateByUrl(this.router.url.replace(/^\/community/, '/support'));
        return rows;
      }
      void this.router.navigate([
        rows.some((row) => row.access_status === 'active') ? '/dashboard' : '/beta-ended',
      ]);
    }
    return rows;
  }

  private clear(): void {
    this.checking = false;
    this.latestRefresh = null;
    this.serverOffset.set(0);
    this.verifiedUserId.set(null);
    this.rows.set([]);
    this.error.set(null);
    this.accountId = null;
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = null;
    for (const channel of this.channels) void this.supabase.client.removeChannel(channel);
    this.channels = [];
  }
}
