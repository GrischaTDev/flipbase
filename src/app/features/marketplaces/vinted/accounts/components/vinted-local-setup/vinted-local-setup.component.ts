import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  TemplateRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  BROWSER_EXTENSION_STORE_URL,
  canInstallBrowserExtension,
} from '../../../../../../core/config/browser-extension-store';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import {
  clearPendingExtensionInstallation,
  readPendingExtensionInstallation,
  savePendingExtensionInstallation,
} from '../../models/pending-extension-installation';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedLocalExtensionBridge } from '../../services/vinted-local-extension-bridge';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';

/** Richtet die lokale Verbindung ein: Erweiterung installieren, Vinted-Konto verbinden, Daten übernehmen. */
@Component({
  selector: 'app-vinted-local-setup',
  imports: [
    NgTemplateOutlet,
    BadgeComponent,
    ButtonComponent,
    LoadingIndicatorComponent,
    NoticeBannerComponent,
  ],
  templateUrl: './vinted-local-setup.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block min-w-0',
    '(window:blur)': 'leavePage()',
    '(window:focus)': 'returnToPage()',
    '(document:visibilitychange)': 'pageVisibilityChanged()',
  },
})
export class VintedLocalSetupComponent {
  /** Vorhandenes Konto; ohne Angabe entsteht beim Verbinden ein neues mit `accountName`. */
  readonly connection = input<MarketplaceConnection | null>(null);
  readonly accountName = input('');
  readonly actionsInFooter = input(false);
  readonly connecting = output<void>();
  readonly finished = output<void>();
  readonly actions = viewChild<TemplateRef<unknown>>('actionsTemplate');

  readonly extension = inject(VintedLocalExtensionBridge);
  readonly local = inject(VintedLocalExtensionStore);
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly context = computed(() =>
    JSON.stringify([this.auth.currentUser()?.id, this.workspace.currentWorkspace()?.id]),
  );

  protected readonly storeUrl = BROWSER_EXTENSION_STORE_URL;
  protected readonly installable = canInstallBrowserExtension(navigator.userAgent);
  readonly installationStarted = signal(readPendingExtensionInstallation(this.context()) !== null);
  private leftPage = false;
  private destroyed = false;

  private readonly createdConnection = signal<MarketplaceConnection | null>(null);
  readonly progress = signal<'account' | 'confirmation' | 'import' | null>(null);
  readonly error = signal<string | null>(null);
  /** Auf der Kontoseite zählen auch Fehler beim Laden oder Widerrufen der Freigabe. */
  readonly visibleError = computed(() => {
    if (this.progress()) return null;
    return this.error() ?? (this.connection() ? this.local.error() : null);
  });
  readonly username = signal<string | null>(null);
  readonly importedListings = signal<number | null>(null);

  readonly stage = computed<'extension' | 'account' | 'done'>(() => {
    if (this.importedListings() !== null) return 'done';
    return this.extension.installed() || this.progress() !== null ? 'account' : 'extension';
  });
  /** Schritt im gemeinsamen Ablauf; Schritt 1 ist die Benennung des Kontos. */
  readonly step = computed<2 | 3 | 4>(() => {
    if (this.stage() === 'done') return 4;
    return this.stage() === 'account' ? 3 : 2;
  });
  /** Dieses Browserprofil ist schon fest mit einem anderen Konto verknüpft. */
  readonly otherProfileAccount = computed(() => {
    const binding = this.extension.localAccount();
    const connectionId = (this.connection() ?? this.createdConnection())?.connectionId;
    return binding && binding.boundConnectionId !== connectionId ? binding : null;
  });

  constructor() {
    this.extension.checkInstallation();
    effect(() => {
      if (this.extension.installed()) clearPendingExtensionInstallation();
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearPendingExtensionInstallation();
    });
  }

  startInstallation(): void {
    savePendingExtensionInstallation({
      context: this.context(),
      accountName: this.connection() ? null : this.accountName(),
    });
    this.installationStarted.set(true);
  }

  protected leavePage(): void {
    this.leftPage = true;
  }

  protected pageVisibilityChanged(): void {
    if (document.visibilityState === 'hidden') this.leavePage();
    else this.returnToPage();
  }

  /** Chrome bindet eine neue Erweiterung erst beim nächsten Laden in offene Seiten ein. */
  protected returnToPage(): void {
    if (!this.leftPage) return;
    this.leftPage = false;
    if (this.installationStarted() && this.stage() === 'extension') this.reloadPage();
  }

  reloadPage(): void {
    if (this.connection()) location.reload();
    else location.assign('/marketplaces/vinted/accounts?add=local');
  }

  async connect(): Promise<void> {
    if (this.progress() || this.otherProfileAccount()) return;
    this.error.set(null);
    this.progress.set('account');
    this.connecting.emit();
    try {
      await this.connectAccount();
    } catch (error) {
      if (!this.destroyed)
        this.error.set(
          error instanceof Error ? error.message : 'Das Konto konnte nicht verbunden werden.',
        );
    } finally {
      this.progress.set(null);
    }
  }

  private async connectAccount(): Promise<void> {
    // Erst lesen, dann anlegen: Ohne Vinted-Anmeldung bleibt kein leeres Konto zurück.
    let connection = this.connection() ?? this.createdConnection();
    const identity = await this.local.identify();
    if (this.destroyed) return;
    this.username.set(identity.identity.username);
    if (!connection) {
      connection = await this.createConnection();
      if (this.destroyed) return;
    }
    await this.local.loadConnection(connection);
    if (this.destroyed) return;

    const alreadyLinked =
      this.local.hasValidBinding() &&
      this.local.canUseBrowserProfile() &&
      this.local.binding()?.externalAccountId === identity.identity.id;
    if (!alreadyLinked) {
      this.progress.set('confirmation');
      await this.local.prepare(identity);
      this.throwLocalError();
      await this.local.approve();
      if (this.destroyed) return;
      this.throwLocalError();
      if (!(await this.local.waitForBrowserProfile()))
        throw new Error('Die Erweiterung hat die Verbindung nicht bestätigt. Versuche es erneut.');
    }
    if (this.destroyed) return;
    this.progress.set('import');
    await this.local.sync();
    if (this.destroyed) return;
    this.throwLocalError();
    const imported = this.local.imported();
    if (!imported) throw new Error('Die Daten wurden nicht übernommen. Versuche es erneut.');
    this.importedListings.set(imported.counts.publication);
  }

  private async createConnection(): Promise<MarketplaceConnection> {
    const connectionId = await this.accounts.createConnection(this.accountName());
    const connection = this.accounts
      .connections()
      .find((account) => account.connectionId === connectionId);
    if (!connection)
      throw new Error(
        this.accounts.mutationError() ??
          'Das Konto konnte nicht angelegt werden. Versuche es erneut.',
      );
    this.createdConnection.set(connection);
    return connection;
  }

  private throwLocalError(): void {
    const message = this.local.error();
    if (message) throw new Error(message);
  }
}
