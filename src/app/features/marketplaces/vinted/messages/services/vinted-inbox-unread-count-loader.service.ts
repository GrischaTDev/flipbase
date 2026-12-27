import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { LoggerService } from '../../../../../core/services/logger.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { VintedAccountListPage } from '../../accounts/models/vinted-account-list';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { MarketplaceMessageNotificationStore } from './marketplace-message-notification.store';
import { VintedAccountViewService } from '../../accounts/services/vinted-account-view.service';
import { VintedInboxUnreadCountStore } from './vinted-inbox-unread-count.store';

interface UnreadCountRequest {
  readonly key: string;
  readonly freshness: string;
  readonly workspaceId: string;
  readonly connectionId?: string;
}

/**
 * Lädt die Zahl ungelesener Vinted-Gespräche, solange die Vinted-Arbeitsfläche
 * offen ist, und gibt sie an die Seitenleiste weiter. Die Zahl folgt derselben
 * Kontoauswahl wie das Postfach.
 */
@Injectable()
export class VintedInboxUnreadCountLoader {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly api = inject(MarketplaceApiService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly logger = inject(LoggerService);
  private readonly messageNotifications = inject(MarketplaceMessageNotificationStore);
  private readonly unreadCount = inject(VintedInboxUnreadCountStore);
  private readonly result = signal<{
    readonly key: string;
    readonly page: VintedAccountListPage;
  } | null>(null);
  private revision = 0;
  private destroyed = false;

  /** Neue Nachrichtenmeldungen sind der Anlass, die Zahl neu zu lesen. */
  private readonly notificationSignature = computed(() =>
    this.messageNotifications
      .notifications()
      .map((notification) => notification.id)
      .join(','),
  );

  private readonly request = computed<UnreadCountRequest | null>(
    () => {
      if (!this.accounts.canManage()) return null;
      const userId = this.auth.currentUser()?.id;
      const workspaceId = this.workspace.currentWorkspace()?.id;
      const connections = this.accounts.connections();
      if (!userId || !workspaceId || !connections.length) return null;
      const allAccounts = this.accountView.showAllAccounts();
      const connectionId = allAccounts
        ? undefined
        : this.accounts.selectedConnection()?.connectionId;
      if (!allAccounts && !connectionId) return null;
      return {
        key: JSON.stringify([userId, workspaceId, connectionId ?? null]),
        freshness: JSON.stringify([
          connections.map((account) => [account.connectionId, account.lastSyncedAt]),
          this.notificationSignature(),
          this.accounts.conversationReadRevision(),
          this.unreadCount.revision(),
        ]),
        workspaceId,
        connectionId,
      };
    },
    { equal: (left, right) => left?.key === right?.key && left?.freshness === right?.freshness },
  );

  /** Bis zur ersten Antwort für eine neue Auswahl bleibt der Punkt ohne Zahl. */
  readonly count = computed(() => {
    const result = this.result();
    if (!result || result.key !== this.request()?.key) return 0;
    const alreadyRead = result.page.items.filter(
      (entry) => entry.unread && !this.accounts.withConversationReadState(entry).unread,
    ).length;
    return Math.max(0, (result.page.filterCounts.unread ?? 0) - alreadyRead);
  });

  constructor() {
    this.unreadCount.onRefresh(() => this.accounts.refreshInbox());
    effect(() => {
      const target = this.request();
      untracked(() => void this.load(target));
    });
    effect(() => this.unreadCount.publish(this.count()));
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.revision++;
      this.unreadCount.publish(0);
    });
  }

  private async load(target: UnreadCountRequest | null): Promise<void> {
    const revision = ++this.revision;
    if (!target || this.destroyed) return;
    try {
      const page = await this.api.readVintedList({
        workspaceId: target.workspaceId,
        kind: 'conversation',
        filter: 'unread',
        connectionId: target.connectionId,
      });
      if (revision !== this.revision) return;
      this.result.set({ key: target.key, page });
    } catch {
      // Eine fehlende Zahl ist kein Bedienfehler; die letzte bekannte Zahl bleibt stehen.
      if (revision === this.revision)
        this.logger.warn('Die Zahl ungelesener Vinted-Gespräche konnte nicht geladen werden.');
    }
  }
}
