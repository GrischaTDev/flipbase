import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import type { MarketplaceConnection } from '../../models/marketplace.models';
import type { MarketplaceMessagePermission } from '../../models/vinted-messaging-response';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { VintedMessagingApiService } from '../../services/vinted-messaging-api.service';

@Component({
  selector: 'app-vinted-message-send-settings',
  imports: [ButtonComponent],
  templateUrl: './vinted-message-send-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedMessageSendSettingsComponent {
  readonly account = input.required<MarketplaceConnection>();
  readonly permission = signal<MarketplaceMessagePermission | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  private readonly local = inject(VintedLocalExtensionStore, { optional: true });
  private readonly toast = inject(ToastService);
  private readonly api = inject(VintedMessagingApiService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private key: string | null = null;
  private revision = 0;
  private destroyed = false;

  constructor() {
    effect(() => {
      const account = this.account();
      const workspace = this.workspace.currentWorkspace();
      const userId = this.auth.currentUser()?.id;
      const key =
        userId && workspace?.id === account.workspaceId && !workspace.archived_at
          ? this.accountKey(userId, account)
          : null;
      untracked(() => {
        this.key = key;
        this.revision++;
        this.permission.set(null);
        this.error.set(null);
        this.busy.set(false);
        this.loading.set(!!key);
        if (key) void this.reload();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.revision++;
    });
  }

  async reload(): Promise<void> {
    const key = this.key;
    if (!key || this.destroyed || this.busy()) return;
    const revision = ++this.revision;
    this.loading.set(true);
    this.error.set(null);
    try {
      const permission = await this.api.readPermission(this.account());
      if (this.isCurrent(key, revision)) this.permission.set(permission);
    } catch {
      if (this.isCurrent(key, revision))
        this.reportError('Die Einstellung für den Nachrichtenversand konnte nicht geladen werden.');
    } finally {
      if (this.isCurrent(key, revision)) this.loading.set(false);
    }
  }

  async approve(): Promise<void> {
    const key = this.key;
    const account = this.account();
    if (
      !key ||
      !this.permission() ||
      this.permission()?.allowed ||
      this.busy() ||
      this.loading() ||
      !account.externalAccountId ||
      account.status !== 'connected'
    )
      return;
    const revision = ++this.revision;
    this.busy.set(true);
    this.error.set(null);
    const isCurrent = () => this.isCurrent(key, revision);
    try {
      if (account.executionMode === 'cloud') {
        const permission = await this.api.approveCloud(account, account.externalAccountId);
        if (!isCurrent()) return;
        if (!permission.allowed || permission.executionMode !== 'cloud') throw new Error();
        this.permission.set(permission);
      } else if (this.local) {
        const local = this.local;
        await local.loadConnection(account);
        if (!isCurrent() || !local.isCurrentConnection(account)) return;
        if (!local.messagesAllowed()) await local.approveInbox();
        if (!isCurrent() || !local.isCurrentConnection(account)) return;
        if (!local.binding()?.messagesSend && !(await local.approveSend())) {
          throw new Error(
            local.error() ?? 'Prüfe die lokale Verbindung im passenden Browserprofil.',
          );
        }
        if (!isCurrent() || !local.isCurrentConnection(account)) return;
        const permission = await this.api.readPermission(account);
        if (!isCurrent()) return;
        if (!permission.allowed || permission.executionMode !== 'local') throw new Error();
        this.permission.set(permission);
      }
    } catch (error) {
      if (isCurrent())
        this.reportError(
          error instanceof Error && error.message
            ? error.message
            : 'Der Nachrichtenversand konnte nicht freigegeben werden.',
        );
    } finally {
      if (isCurrent()) this.busy.set(false);
    }
  }

  async revoke(): Promise<void> {
    const key = this.key;
    const permission = this.permission();
    if (
      !key ||
      !permission?.allowed ||
      permission.executionMode !== 'cloud' ||
      this.loading() ||
      this.busy() ||
      this.error()
    )
      return;
    const revision = ++this.revision;
    this.busy.set(true);
    try {
      const revoked = await this.api.revokeCloud(this.account(), permission.authorizationVersion);
      if (this.isCurrent(key, revision)) this.permission.set(revoked);
    } catch {
      if (this.isCurrent(key, revision))
        this.reportError(
          'Der Nachrichtenversand konnte nicht deaktiviert werden. Lade die Einstellung erneut.',
        );
    } finally {
      if (this.isCurrent(key, revision)) this.busy.set(false);
    }
  }

  private isCurrent(key: string, revision: number): boolean {
    const account = this.account();
    const workspace = this.workspace.currentWorkspace();
    return (
      !this.destroyed &&
      revision === this.revision &&
      this.key === key &&
      !workspace?.archived_at &&
      workspace?.id === account.workspaceId &&
      this.accountKey(this.auth.currentUser()?.id, account) === key
    );
  }

  private accountKey(userId: string | undefined, account: MarketplaceConnection): string {
    return JSON.stringify([
      userId,
      account.workspaceId,
      account.connectionId,
      account.externalAccountId,
      account.executionMode,
      account.status,
    ]);
  }

  private reportError(message: string): void {
    this.error.set(message);
    this.toast.error(message);
  }
}
