import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { WebhookService } from '../../../../../core/services/webhook.service';
import { VintedInboxUnreadCountStore } from './vinted-inbox-unread-count.store';
import { NotificationArrivalTracker } from '../../../../../core/models/notification-arrival-tracker';
import {
  messageNotificationToInbox,
  type MessageNotificationFeed,
} from '../models/marketplace-message-notifications';
import {
  MarketplaceMessageNotificationApiService,
  MessageNotificationApiError,
} from './marketplace-message-notification-api.service';
@Injectable({ providedIn: 'root' })
export class MarketplaceMessageNotificationStore {
  private readonly api = inject(MarketplaceMessageNotificationApiService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly webhook = inject(WebhookService);
  private readonly inbox = inject(VintedInboxUnreadCountStore);
  private readonly notificationArrivals = new NotificationArrivalTracker();
  private readonly context = computed(() => {
    const userId = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return userId &&
      workspace &&
      !workspace.archived_at &&
      this.workspace.canManageMarketplaceAccounts()
      ? JSON.stringify([userId, workspace.id])
      : null;
  });
  private readonly loadedContext = signal<string | null>(null);
  private readonly feed = signal<MessageNotificationFeed | null>(null);
  private readonly loadError = signal<string | null>(null);
  private disconnect: (() => void) | null = null;
  private revision = 0;
  private destroyed = false;
  readonly notifications = computed(() =>
    this.context() && this.context() === this.loadedContext()
      ? (this.feed()?.items ?? []).map(messageNotificationToInbox)
      : [],
  );
  readonly unreadCount = computed(() =>
    this.context() && this.context() === this.loadedContext() ? (this.feed()?.unreadCount ?? 0) : 0,
  );
  readonly error = computed(() =>
    this.context() === this.loadedContext() ? this.loadError() : null,
  );
  constructor() {
    effect(() => {
      const key = this.context();
      untracked(() => {
        this.revision++;
        this.disconnect?.();
        this.disconnect = null;
        this.feed.set(null);
        this.notificationArrivals.reset();
        this.loadError.set(null);
        this.loadedContext.set(key);
        if (key) {
          this.connect();
          void this.reload();
        }
      });
    });
    effect(() => {
      const token = this.auth.session()?.access_token;
      if (this.context() && token) this.api.authenticate(token);
    });
    const timer = setInterval(() => {
      if (this.context()) void this.reload();
    }, 30_000);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.revision++;
      clearInterval(timer);
      this.disconnect?.();
      this.disconnect = null;
      this.feed.set(null);
      this.notificationArrivals.reset();
    });
  }
  private connect(): void {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (this.disconnect || !workspaceId || !this.context() || this.destroyed) return;
    try {
      this.disconnect = this.api.listen(
        workspaceId,
        () => {
          if (this.workspace.currentWorkspace()?.id === workspaceId) this.inbox.refresh();
          void this.reload();
        },
        () => {
          void this.reload();
        },
      );
    } catch {
      this.disconnect = null;
    }
  }
  async reload(): Promise<void> {
    const key = this.context();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!key || !workspaceId || this.destroyed) return;
    const revision = ++this.revision;
    try {
      const feed = await this.api.read(workspaceId);
      if (this.destroyed || key !== this.context() || revision !== this.revision) return;
      if (feed.workspaceId !== workspaceId) throw new MessageNotificationApiError('request_failed');
      this.feed.set(feed);
      this.loadedContext.set(key);
      this.loadError.set(null);
      this.connect();
      const arrivals = this.notificationArrivals.takeNew(
        feed.items.map(messageNotificationToInbox),
      );
      if (arrivals.length) this.webhook.playNotificationSound(arrivals.map((item) => item.type));
    } catch (error) {
      if (this.destroyed || key !== this.context() || revision !== this.revision) return;
      if (error instanceof MessageNotificationApiError && error.code === 'forbidden') {
        this.revision++;
        this.feed.set(null);
        this.notificationArrivals.reset();
        this.disconnect?.();
        this.disconnect = null;
        this.loadError.set(null);
      } else
        this.loadError.set(
          error instanceof Error
            ? error.message
            : 'Nachrichtenmeldungen konnten nicht geladen werden.',
        );
    }
  }
  async markAsRead(id: string): Promise<void> {
    await this.mark(id.startsWith('marketplace-message:') ? id.slice(20) : id, false);
  }
  async markAllAsRead(): Promise<void> {
    // Auch ein leeres Meldungsfenster kann zu einem Postfach mit ungelesenen Gesprächen gehören.
    if (this.context() && (this.feed() || this.inbox.count())) await this.mark(null, false);
  }
  async clearNotifications(): Promise<void> {
    if (this.feed()?.items.length) await this.mark(null, true);
  }
  /** Markiert oder leert nur die genannten Meldungen und liest danach einmal neu. */
  async updateSelected(ids: readonly string[], clear: boolean): Promise<void> {
    if (!ids.length) return;
    const key = this.context();
    try {
      for (const id of ids) {
        if (key !== this.context()) return;
        await this.send(id.slice('marketplace-message:'.length), clear);
      }
    } finally {
      if (key === this.context()) await this.reload();
    }
  }
  private async mark(id: string | null, clear: boolean): Promise<void> {
    const key = this.context();
    await this.send(id, clear);
    if (key === this.context()) {
      if (id === null && !clear) this.inbox.refresh();
      await this.reload();
    }
  }
  private async send(id: string | null, clear: boolean): Promise<void> {
    const key = this.context();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!key || !workspaceId) throw new MessageNotificationApiError('forbidden');
    try {
      await this.api.mark(workspaceId, id, clear);
    } catch (error) {
      if (
        key === this.context() &&
        error instanceof MessageNotificationApiError &&
        error.code === 'forbidden'
      ) {
        this.revision++;
        this.feed.set(null);
        this.notificationArrivals.reset();
        this.disconnect?.();
        this.disconnect = null;
      }
      throw error;
    }
  }
}
