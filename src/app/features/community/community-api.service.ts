import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import type { Json } from '../../core/models/supabase.types';
import type { AppNotification } from '../../core/models/webhook.models';
import { AuthService } from '../../core/services/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
import type { CommunityPerson } from './community-contracts';
import { communityHandle } from './community-profile';
export type { CommunityPerson } from './community-contracts';

export interface CommunityOverview {
  profile: CommunityPerson | null;
  paid: boolean;
  staff: boolean;
  permissions?: readonly string[];
  tickets: number;
  reports: number;
  popular: readonly { id: number; title: string; votes: number; status: string }[];
}
interface Notice {
  id: number;
  kind: string;
  target: keyof typeof destinations;
  entity: string;
  messageId?: number | null;
  read: boolean;
  timestamp: string;
}
const destinations = {
  privacy: '/privacy-requests',
  privacy_admin: '/admin/privacy',
  team: '/admin/community/tickets',
  reports: '/admin/community/reports',
  feedback_admin: '/admin/community/feedback',
  chat: '/community/chat',
  direct: '/community/chat',
  feedback: '/community/feedback',
  tickets: '/community/tickets',
};
const noticeTitle: Record<string, string> = {
  privacy_request: 'Neue Datenschutzanfrage',
  privacy_reply: 'Antwort auf deine Datenschutzanfrage',
  privacy_overdue: 'Datenschutzanfrage überfällig',
  ticket_reminder: 'Deine Antwort im Ticket steht aus',
  ticket_overdue: 'Ticket wartet auf das Support-Team',
  new_ticket: 'Neues Supportticket',
  ticket_reply: 'Neue Antwort im Ticket',
  solve: 'Ticket gelöst',
  reopen: 'Ticket wieder geöffnet',
  post: 'Neuer Beitrag',
  post_change: 'Aktualisierung zu deinem Beitrag',
  post_report: 'Beitrag gemeldet',
  mention: 'Du wurdest im Chat erwähnt',
  request: 'Neue Nachrichtenanfrage',
  direct: 'Neue Direktnachricht',
  decision: 'Entscheidung der Moderation',
  reviewed: 'Deine Meldung wurde geprüft',
  report: 'Neue Chatmeldung',
};
export function communityNotification(row: Notice, teamView = false): AppNotification {
  const ticket = row.target === 'team' || row.target === 'tickets';
  const detail =
    row.target === 'privacy' || row.target === 'privacy_admin'
      ? 'DS-' + row.entity
      : ticket
        ? 'FB-' + row.entity
        : row.target === 'reports'
          ? 'M-' + row.entity
          : row.target.startsWith('feedback')
            ? 'Bugs & Ideen'
            : 'Live-Chat';
  return {
    id: 'community:' + row.id,
    type: 'system',
    title: noticeTitle[row.kind] ?? 'Community & Support',
    message: detail,
    timestamp: row.timestamp,
    read: row.read,
    link:
      (teamView
        ? destinations[row.target].replace('/admin/community/', '/team/community/')
        : destinations[row.target]) +
      '?target=' +
      encodeURIComponent(row.entity) +
      (row.target === 'direct' ? '&direct=1' : '') +
      (row.messageId && (ticket || row.target === 'direct') ? '&message=' + row.messageId : ''),
  };
}

export function communityLinkLabel(count: number, label = 'Community') {
  if (!count) return label;
  return (
    label +
    ', ' +
    (count === 1 ? '1 ungelesene Privatnachricht' : count + ' ungelesene Privatnachrichten')
  );
}

@Injectable({ providedIn: 'root' })
export class CommunityApiService {
  private readonly db = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private readonly operator = inject(PlatformOperatorService);
  private readonly router = inject(Router);
  readonly teamAccess = signal(false);
  readonly invited = signal(false);
  private readonly inbox = signal<{
    items: AppNotification[];
    unread: number;
    unreadDirect: number;
  }>({
    items: [],
    unread: 0,
    unreadDirect: 0,
  });
  readonly notifications = computed(() => this.inbox().items);
  readonly unreadCount = computed(() => this.inbox().unread);
  readonly unreadDirectCount = computed(() => this.inbox().unreadDirect);
  readonly revision = signal(0);
  readonly chatRevision = signal(0);
  readonly profile = signal<CommunityPerson | null>(null);
  private sequence = 0;
  constructor() {
    const account = computed(() => this.auth.currentUser()?.id);
    effect((onCleanup) => {
      const id = account();
      this.sequence++;
      this.profile.set(null);
      this.teamAccess.set(false);
      this.invited.set(false);
      this.inbox.set({ items: [], unread: 0, unreadDirect: 0 });
      if (!id) return;
      const stop = this.watch('community:account:' + id, () => void this.reload());
      untracked(() => void this.reload());
      const resume = () => {
        if (document.visibilityState === 'visible') {
          void this.reload();
          this.revision.update((n) => n + 1);
        }
      };
      document.addEventListener('visibilitychange', resume);
      onCleanup(() => {
        stop();
        document.removeEventListener('visibilitychange', resume);
      });
    });
  }
  watch(topic: string, refresh?: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        const revision = topic === 'community:chat:general' ? this.chatRevision : this.revision;
        revision.update((n) => n + 1);
        refresh?.();
      }, 120);
    };
    const channel = this.db
      .channel(topic, { config: { private: true } })
      .on('broadcast', { event: 'community_changed' }, update)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') update();
      });
    return () => {
      clearTimeout(timer);
      void this.db.removeChannel(channel);
    };
  }
  async createProfile(displayName: string): Promise<CommunityPerson> {
    const name = displayName.trim();
    // Der Server entscheidet beim Einfügen atomar, ob das Kürzel noch frei ist.
    for (let attempt = 0; attempt < 3; attempt++) {
      const handle = communityHandle(name, attempt > 0);
      try {
        return await this.request<CommunityPerson>('profile', { name, handle });
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'Dieses Kürzel ist schon vergeben.') {
          throw error;
        }
      }
    }
    throw new Error('Das Profil konnte nicht erstellt werden. Bitte versuche es erneut.');
  }

  async request<T>(action: string, payload: object = {}): Promise<T> {
    const id = this.auth.currentUser()?.id;
    if (!id) throw new Error('Bitte melde dich erneut an.');
    const { data, error } = await this.db.rpc('community_request', {
      p_action: action,
      p_payload: payload as Json,
    });
    if (id !== this.auth.currentUser()?.id) throw new Error('Das Konto wurde gewechselt.');
    if (error)
      throw new Error(
        error.code === 'P0001'
          ? error.message
          : 'Die Anfrage konnte nicht abgeschlossen werden. Bitte versuche es erneut.',
      );
    return data as T;
  }
  async reload() {
    const seq = ++this.sequence;
    const id = this.auth.currentUser()?.id;
    if (!id) return;
    try {
      const box = await this.request<{
        items: (Notice | { target: 'team_invite' })[];
        unread: number;
        unreadDirect?: number;
        permissions?: string[];
        invited?: boolean;
      }>('inbox');
      if (this.sequence !== seq) return;
      // Die offene Einladung bleibt auch außerhalb der letzten 50 Einträge und nach dem Leeren sichtbar.
      this.invited.set(!!box.invited);
      const isAdmin = box.permissions?.includes('admin');
      if (box.permissions) {
        this.operator.syncPermissions(id, box.permissions);
        this.teamAccess.set(box.permissions.length > 0);
        if (!isAdmin && /^\/admin(?:\/|$)/.test(this.router.url))
          void this.router.navigateByUrl('/team');
      }
      this.inbox.set({
        items: box.items
          .filter((row) => row.target !== 'team_invite')
          .map((row) => communityNotification(row, isAdmin === false)),
        unread: box.unread,
        unreadDirect: box.unreadDirect ?? 0,
      });
    } catch {
      // Eine unterbrochene Verbindung behält den letzten Stand bis zur erneuten Anmeldung am Kanal.
    }
  }
  async markRead(target: string, entity: string) {
    await this.update('read', { target, entity });
  }
  private async update(action: string, payload?: object) {
    await this.request(action, payload);
    await this.reload();
  }
  markAsRead(id: string) {
    return this.update('read', { id: Number(id.slice('community:'.length)) });
  }
  markAllAsRead() {
    return this.update('read_all');
  }
  clearNotifications() {
    return this.update('clear');
  }

  async upload(file: File): Promise<string> {
    const { encodeScreenshot } = await import('./support-image');
    const user = this.auth.currentUser()?.id;
    const base64 = await encodeScreenshot(file);
    if (user !== this.auth.currentUser()?.id) throw new Error('Das Konto wurde gewechselt.');
    return this.request<string>('ticket_upload', { base64 });
  }
  async download(path: string): Promise<Blob> {
    const encoded = await this.request<string>('ticket_download', { path });
    return new Blob([Uint8Array.from(atob(encoded), (letter) => letter.charCodeAt(0))], {
      type: encoded.startsWith('/9j/') ? 'image/jpeg' : 'image/webp',
    });
  }
  discard(path: string) {
    return this.request<void>('ticket_discard', { path });
  }
}
