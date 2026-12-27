import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import {
  type ModalSize,
  ModalShellComponent,
} from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { LucideLink2 } from '@lucide/angular';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { MarketplaceCloudSetupStore } from '../../services/marketplace-cloud-setup.store';
import { VintedCloudBrowserComponent } from '../vinted-cloud-browser/vinted-cloud-browser.component';
import { VintedAccountGridComponent } from '../vinted-account-grid/vinted-account-grid.component';

@Component({
  selector: 'app-marketplace-connect',
  imports: [
    ButtonComponent,
    ModalShellComponent,
    NoticeBannerComponent,
    VintedCloudBrowserComponent,
    VintedAccountGridComponent,
  ],
  templateUrl: './marketplace-connect.component.html',
  providers: [MarketplaceCloudSetupStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class MarketplaceConnectComponent {
  readonly accounts = inject(MarketplaceAccountStore);
  readonly cloud = inject(MarketplaceCloudSetupStore);
  readonly previewActive = signal(false);
  readonly browserConnectionId = signal<string | null>(null);
  readonly modalSize = computed<ModalSize>(() => (this.previewActive() ? '2xl' : 'lg'));
  protected readonly loginIcon = LucideLink2;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly attemptedLoginContext = signal<string | null>(null);
  private destroyed = false;
  private readonly requestedId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('connectionId'))),
    { initialValue: this.route.snapshot.paramMap.get('connectionId') },
  );
  readonly reconnectRequested = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('reauth') === '1')),
    { initialValue: this.route.snapshot.queryParamMap.get('reauth') === '1' },
  );
  /** Der Geldbeutel öffnet dieselbe Kontositzung direkt auf Vinteds Auszahlseite. */
  readonly payoutRequested = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('payout') === '1')),
    { initialValue: this.route.snapshot.queryParamMap.get('payout') === '1' },
  );
  readonly requestedConnection = computed(
    () =>
      this.accounts.connections().find((item) => item.connectionId === this.requestedId()) ?? null,
  );
  private readonly loginContext = computed(() =>
    JSON.stringify([
      this.auth.currentUser()?.id,
      this.workspace.currentWorkspace()?.id,
      this.requestedId(),
    ]),
  );
  readonly activeCloudSetup = computed(() => {
    const setup = this.cloud.setup();
    return setup?.connectionId === this.requestedId() &&
      (!this.cloud.resuming() || this.browserConnectionId() === this.requestedId())
      ? setup
      : null;
  });
  readonly selected = computed(
    () =>
      this.requestedConnection() !== null &&
      this.accounts.selectedConnection()?.connectionId === this.requestedId(),
  );

  constructor() {
    effect(() => {
      const connectionId = this.requestedId();
      const connection = this.requestedConnection();
      const canOpen =
        connection?.executionMode === 'cloud' &&
        connection.status !== 'paused' &&
        connection.status !== 'blocked';
      if (
        this.browserConnectionId() !== connectionId ||
        (!this.accounts.loading() && (!canOpen || !this.accounts.canManage()))
      )
        this.browserConnectionId.set(null);
      if (
        canOpen &&
        this.selected() &&
        this.accounts.canManage() &&
        !this.accounts.loading() &&
        !this.cloud.busy() &&
        this.attemptedLoginContext() !== this.loginContext()
      )
        untracked(() => void this.prepareLogin());
    });
    effect(() => {
      const connection = this.requestedConnection();
      if (connection && this.accounts.canManage() && !this.selected()) {
        void this.accounts.selectConnection(connection.connectionId);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
    });
  }

  async prepareLogin(): Promise<void> {
    const connection = this.requestedConnection();
    if (
      !connection ||
      !this.selected() ||
      !this.accounts.canManage() ||
      this.cloud.busy() ||
      connection.executionMode !== 'cloud' ||
      connection.status === 'paused' ||
      connection.status === 'blocked'
    )
      return;
    const context = this.loginContext();
    this.attemptedLoginContext.set(context);
    this.browserConnectionId.set(null);
    const prepared = await this.cloud.prepareLogin(connection.connectionId);
    if (
      this.destroyed ||
      this.loginContext() !== context ||
      !this.accounts.canManage() ||
      this.accounts.selectedConnection()?.connectionId !== connection.connectionId
    )
      return;
    if (prepared?.status === 'normal' || prepared?.status === 'ready')
      this.browserConnectionId.set(connection.connectionId);
  }

  finishCloudDialog(setupId: string): void {
    if (this.activeCloudSetup()?.setupId !== setupId) return;
    this.cloud.releaseCompletedSetup(setupId);
    this.close();
  }

  close(): void {
    void this.cloud.cancel();
    void this.router.navigate(['/marketplaces/vinted']);
  }

  async upgrade(): Promise<void> {
    const connection = this.requestedConnection();
    if (
      !connection ||
      !this.selected() ||
      connection.executionMode !== 'local' ||
      connection.status === 'paused' ||
      connection.status === 'blocked'
    )
      return;
    await this.cloud.begin({ connectionId: connection.connectionId });
  }
}
