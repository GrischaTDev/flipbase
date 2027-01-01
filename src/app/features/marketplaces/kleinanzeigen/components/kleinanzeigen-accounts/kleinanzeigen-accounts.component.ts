import { MarketplaceAccountHeaderComponent } from '../../../shared/components/marketplace-account-header/marketplace-account-header.component';
import {
  kleinanzeigenAccountStatus,
  kleinanzeigenSyncIssue,
} from '../../models/kleinanzeigen-account-status';
import { BROWSER_EXTENSION_STORE_URL } from '../../../../../core/config/browser-extension-store';
import { AuthService } from '../../../../../core/services/auth.service';
import { LastKnownValuesService } from '../../../../../core/services/last-known-values.service';
import { PreparedReadService } from '../../../../../core/services/prepared-read.service';
import {
  kleinanzeigenAccountsReadKey,
  lastReadKey,
} from '../../../overview/models/marketplace-overview-read-key';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  type TemplateRef,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { LucideRefreshCw, LucideLink, LucideUnplug } from '@lucide/angular';
import { ButtonComponent } from '../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../shared/components/badge/badge.component';
import { NoticeBannerComponent } from '../../../../../shared/components/notice-banner/notice-banner.component';
import { LoadingIndicatorComponent } from '../../../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../../../shared/components/modal-shell/modal-shell.component';
import { KleinanzeigenAccountService } from '../../services/kleinanzeigen-account.service';
import { KleinanzeigenAccountActionsService } from '../../services/kleinanzeigen-account-actions.service';
import { KleinanzeigenExtensionBridge } from '../../services/kleinanzeigen-extension-bridge';
import type {
  KleinanzeigenAccount,
  KleinanzeigenAccounts,
  KleinanzeigenBinding,
} from '../../../../../../../supabase/functions/_shared/kleinanzeigen-contracts';
@Component({
  selector: 'app-kleinanzeigen-accounts',
  imports: [
    MarketplaceAccountHeaderComponent,
    DatePipe,
    NgTemplateOutlet,
    ButtonComponent,
    BadgeComponent,
    NoticeBannerComponent,
    LoadingIndicatorComponent,
    ModalShellComponent,
  ],
  providers: [KleinanzeigenExtensionBridge, KleinanzeigenAccountActionsService],
  templateUrl: './kleinanzeigen-accounts.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class KleinanzeigenAccountsComponent {
  readonly workspaceId = input.required<string>();
  readonly connectionId = input<string | null>(null);
  readonly setupOnly = input(false);
  readonly actionsInFooter = input(false);
  readonly connectionActions = viewChild<TemplateRef<unknown>>('connectionActionsTemplate');
  readonly managementActions = viewChild<TemplateRef<unknown>>('managementActionsTemplate');
  readonly changed = output<void>();
  readonly connected = output<void>();
  private readonly auth = inject(AuthService);
  private readonly api = inject(KleinanzeigenAccountService);
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly prepared = inject(PreparedReadService);
  private readonly actions = inject(KleinanzeigenAccountActionsService);
  readonly extension = inject(KleinanzeigenExtensionBridge);
  readonly accounts = signal<readonly KleinanzeigenAccount[]>([]);
  readonly visibleAccounts = computed(() => {
    if (this.setupOnly()) return [];
    const connectionId = this.connectionId();
    return connectionId
      ? this.accounts().filter((account) => account.connectionId === connectionId)
      : this.accounts();
  });
  readonly canManage = signal(false);
  readonly loading = signal(false);
  /** Ein bekannter Stand bleibt sichtbar, während er im Hintergrund neu gelesen wird. */
  readonly accountsState = signal<'none' | 'earlier' | 'current'>('none');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly localBinding = signal<KleinanzeigenBinding | null | undefined>(undefined);
  private readonly readingProfile = signal(false);
  /** Solange die Erweiterung antwortet, ist über die Freigabe noch nichts bekannt. */
  readonly checkingBinding = computed(() => this.extension.checking() || this.readingProfile());
  readonly profileIssue = signal<string | null>(null);
  readonly disconnecting = signal<Pick<
    KleinanzeigenAccount,
    'workspaceId' | 'connectionId' | 'externalAccountId' | 'displayName'
  > | null>(null);
  readonly connectionStatus = kleinanzeigenAccountStatus;
  readonly syncIssue = kleinanzeigenSyncIssue;
  readonly refreshIcon = LucideRefreshCw;
  protected readonly storeUrl = BROWSER_EXTENSION_STORE_URL;
  readonly linkIcon = LucideLink;
  readonly unplugIcon = LucideUnplug;
  private contextVersion = 0;
  private loadVersion = 0;
  private destroyed = false;
  constructor() {
    this.extension.checkInstallation();
    effect(() => {
      const workspaceId = this.workspaceId();
      const userId = this.auth.currentUser()?.id;
      untracked(() => {
        this.contextVersion++;
        this.loadVersion++;
        this.actions.cancel();
        this.clearAccounts();
        this.busy.set(false);
        this.error.set(null);
        this.notice.set(null);
        this.disconnecting.set(null);
        this.localBinding.set(undefined);
        this.profileIssue.set(null);
        this.readingProfile.set(false);
        if (userId) void this.reload(workspaceId);
      });
    });
    effect(() => {
      const workspaceId = this.workspaceId();
      const available = this.extension.capabilities().accounts;
      untracked(() => {
        if (available) void this.readProfile(workspaceId);
        else this.localBinding.set(undefined);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.contextVersion++;
      this.loadVersion++;
      this.actions.cancel();
    });
  }
  private current(context: number): boolean {
    return !this.destroyed && context === this.contextVersion;
  }
  async reload(workspaceId = this.workspaceId()): Promise<void> {
    const version = ++this.loadVersion;
    const context = this.lastKnown.currentContext();
    const readKey = kleinanzeigenAccountsReadKey(workspaceId);
    const knownKey = lastReadKey(readKey);

    const earlier = this.lastKnown.read<KleinanzeigenAccounts>(knownKey);
    if (earlier && this.accountsState() === 'none') this.showAccounts(earlier, 'earlier');
    this.loading.set(true);
    try {
      const result =
        this.prepared.take<KleinanzeigenAccounts>(readKey)?.value ??
        (await this.prepared.read(readKey, () => this.api.readAccounts(workspaceId)));
      if (this.destroyed || version !== this.loadVersion || workspaceId !== this.workspaceId())
        return;
      this.showAccounts(result, 'current');
      this.lastKnown.store(knownKey, result, context);
    } catch (error) {
      if (this.destroyed || version !== this.loadVersion) return;
      if (this.accountsState() === 'earlier') {
        this.lastKnown.forget(knownKey);
        this.clearAccounts();
      }
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Die Kleinanzeigen-Konten konnten nicht geladen werden.',
      );
    } finally {
      if (!this.destroyed && version === this.loadVersion) this.loading.set(false);
    }
  }
  private showAccounts(
    { accounts, canManage }: KleinanzeigenAccounts,
    state: 'earlier' | 'current',
  ): void {
    this.accounts.set(accounts);
    this.canManage.set(canManage);
    this.accountsState.set(state);
  }
  private clearAccounts(): void {
    this.accounts.set([]);
    this.canManage.set(false);
    this.accountsState.set('none');
  }
  private async readProfile(workspaceId: string): Promise<void> {
    const context = this.contextVersion;
    this.readingProfile.set(true);
    try {
      const binding = await this.extension.status(workspaceId);
      if (!this.current(context)) return;
      if (binding && binding.workspaceId !== workspaceId)
        throw new Error('Die lokale Kontobindung gehört zu einem anderen Konto.');
      this.localBinding.set(binding);
      this.profileIssue.set(null);
    } catch (error) {
      if (!this.current(context)) return;
      this.localBinding.set(undefined);
      this.profileIssue.set(
        error instanceof Error
          ? error.message
          : 'Das lokale Browserprofil konnte nicht geprüft werden.',
      );
    } finally {
      if (this.current(context)) this.readingProfile.set(false);
    }
  }
  private known(
    account: Pick<KleinanzeigenAccount, 'workspaceId' | 'connectionId' | 'externalAccountId'>,
  ): boolean {
    return (
      account.workspaceId === this.workspaceId() &&
      (this.accounts().some(
        (row) =>
          row.connectionId === account.connectionId &&
          row.externalAccountId === account.externalAccountId,
      ) ||
        (this.localBinding()?.connectionId === account.connectionId &&
          this.localBinding()?.externalAccountId === account.externalAccountId))
    );
  }
  isBound(account: KleinanzeigenAccount): boolean {
    const binding = this.localBinding();
    return (
      !!binding &&
      binding.workspaceId === account.workspaceId &&
      binding.connectionId === account.connectionId &&
      binding.externalAccountId === account.externalAccountId &&
      binding.generation === account.localGrant?.generation
    );
  }
  needsRenewal(account: KleinanzeigenAccount): boolean {
    return (
      !account.localGrant?.active ||
      !account.localGrant.canPublish ||
      (!this.checkingBinding() && !this.isBound(account))
    );
  }
  canSync(account: KleinanzeigenAccount): boolean {
    return (
      !this.busy() &&
      this.extension.capabilities().sync &&
      this.isBound(account) &&
      account.localGrant?.active === true
    );
  }
  async connect(): Promise<void> {
    if (
      this.busy() ||
      !this.canManage() ||
      !this.extension.capabilities().accounts ||
      this.localBinding() !== null
    )
      return;
    const context = this.contextVersion;
    const workspaceId = this.workspaceId();
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const binding = await this.actions.connect(workspaceId, true);
      if (!this.current(context)) return;
      this.localBinding.set(binding);
      this.notice.set('Kontoverbindung freigegeben. Du kannst die Inserate jetzt abgleichen.');
      await this.reload(workspaceId);
      if (this.current(context)) {
        this.changed.emit();
        this.connected.emit();
      }
    } catch (error) {
      if (this.current(context))
        this.error.set(
          error instanceof Error ? error.message : 'Die Kontoverbindung wurde nicht bestätigt.',
        );
    } finally {
      if (this.current(context)) this.busy.set(false);
    }
  }
  async reconnect(account: KleinanzeigenAccount): Promise<void> {
    if (
      !this.known(account) ||
      this.busy() ||
      !this.canManage() ||
      !this.extension.capabilities().accounts
    )
      return;
    const context = this.contextVersion;
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const binding = await this.actions.reconnect(account, true);
      if (!this.current(context)) return;
      if (
        binding.workspaceId !== account.workspaceId ||
        binding.connectionId !== account.connectionId ||
        binding.externalAccountId !== account.externalAccountId
      )
        throw new Error(
          'Die erneuerte Freigabe gehört nicht zu diesem Konto. Prüfe das angemeldete Kleinanzeigen-Konto.',
        );
      this.localBinding.set(binding);
      this.notice.set('Deine Freigabe wurde erneuert. Du kannst die Inserate jetzt abgleichen.');
      await this.reload();
      if (this.current(context)) this.changed.emit();
    } catch (error) {
      if (this.current(context))
        this.error.set(
          error instanceof Error ? error.message : 'Die Freigabe konnte nicht erneuert werden.',
        );
    } finally {
      if (this.current(context)) this.busy.set(false);
    }
  }
  bindingNotice(account: KleinanzeigenAccount): string {
    const binding = this.localBinding();
    if (binding === undefined)
      return 'Die lokale Freigabe konnte noch nicht geprüft werden. Prüfe die Erweiterung in diesem Browserprofil.';
    if (!binding)
      return 'In diesem Browser ist keine gültige Freigabe vorhanden. Melde Dich im passenden Kleinanzeigen-Konto an und erneuere die Freigabe.';
    if (
      binding.connectionId !== account.connectionId ||
      binding.externalAccountId !== account.externalAccountId
    )
      return 'Dieses Browserprofil ist mit einem anderen Kleinanzeigen-Konto verbunden. Öffne das Browserprofil dieses Kontos.';
    return 'Deine lokale Freigabe ist nicht mehr aktuell. Erneuere sie in diesem Browserprofil.';
  }
  async synchronize(account: KleinanzeigenAccount): Promise<void> {
    if (!this.known(account) || !this.canSync(account)) return;
    const context = this.contextVersion;
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await this.actions.synchronize(account);
      if (!this.current(context)) return;
      this.notice.set(result.itemCount + ' Inserate vollständig abgeglichen.');
      await this.reload();
      if (this.current(context)) this.changed.emit();
    } catch (error) {
      if (this.current(context))
        this.error.set(
          error instanceof Error ? error.message : 'Der Abgleich wurde nicht bestätigt.',
        );
    } finally {
      if (this.current(context)) this.busy.set(false);
    }
  }
  async confirmDisconnect(): Promise<void> {
    const account = this.disconnecting();
    if (!account || !this.known(account) || this.busy()) return;
    const context = this.contextVersion;
    this.busy.set(true);
    this.error.set(null);
    try {
      const result = await this.actions.disconnect(account);
      if (!this.current(context)) return;
      this.disconnecting.set(null);
      if (this.localBinding()?.connectionId === account.connectionId)
        this.localBinding.set(result === 'unavailable' ? undefined : null);
      this.notice.set(
        result === 'unavailable'
          ? 'Die Freigabe ist widerrufen. Die lokale Erweiterung war nicht erreichbar; ihre bisherige Freigabe kann nicht mehr verwendet werden.'
          : 'Das Konto wurde aus Flipbase entfernt. Deine Anzeigen auf Kleinanzeigen bleiben erhalten.',
      );
      await this.reload();
      if (this.current(context)) this.changed.emit();
    } catch (error) {
      if (this.current(context))
        this.error.set(
          error instanceof Error ? error.message : 'Die Verbindung konnte nicht getrennt werden.',
        );
    } finally {
      if (this.current(context)) this.busy.set(false);
    }
  }
  accountTypeLabel(account: KleinanzeigenAccount): string {
    return account.accountType === 'private'
      ? 'Privat'
      : account.accountType === 'commercial'
        ? 'Gewerblich'
        : 'Kontotyp unbekannt';
  }
}
