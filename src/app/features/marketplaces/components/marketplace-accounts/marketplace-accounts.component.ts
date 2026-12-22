import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import type { MarketplaceConnection } from '../../models/marketplace.models';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { CLOUD_PURCHASE_PENDING_MESSAGE } from '../../services/marketplace-cloud-setup-api.service';
import { MarketplaceCloudSetupStore } from '../../services/marketplace-cloud-setup.store';
import { VintedLocalExtensionBridge } from '../../services/vinted-local-extension-bridge';
import { LucideCloud, LucideDynamicIcon, LucideLaptop, LucideLink2 } from '@lucide/angular';
import { VintedLocalConnectComponent } from '../vinted-local-connect/vinted-local-connect.component';
import { MarketplaceBrowserTestComponent } from '../marketplace-browser-test/marketplace-browser-test.component';

@Component({
  selector: 'app-marketplace-accounts',
  imports: [
    NgTemplateOutlet,
    LucideDynamicIcon,
    VintedLocalConnectComponent,
    ReactiveFormsModule,
    ButtonComponent,
    LoadingIndicatorComponent,
    ModalShellComponent,
    NoticeBannerComponent,
    TextFieldComponent,
    MarketplaceBrowserTestComponent,
  ],
  templateUrl: './marketplace-accounts.component.html',
  providers: [MarketplaceCloudSetupStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class MarketplaceAccountsComponent {
  readonly embedded = input(false);
  readonly store = inject(MarketplaceAccountStore);
  readonly cloud = inject(MarketplaceCloudSetupStore);
  readonly extension = inject(VintedLocalExtensionBridge);
  readonly loginPreviewActive = signal(false);
  readonly loginWizardStep = signal<2 | 3 | 4>(2);
  readonly cloudPrepareStep = signal<1 | 2 | 3 | 4>(1);
  protected readonly cloudIcon = LucideCloud;
  protected readonly localIcon = LucideLaptop;
  protected readonly linkIcon = LucideLink2;
  readonly cloudPrepareSteps = [
    { n: 1 as const, label: 'Cloud-Platz prüfen' },
    { n: 2 as const, label: 'Sichere Verbindung einrichten' },
    { n: 3 as const, label: 'Vinted-Anmeldung öffnen' },
  ];
  readonly wizardSteps = [
    { n: 1 as const, title: 'Konto', sub: 'Name & Verbindung' },
    { n: 2 as const, title: 'Anmeldung', sub: 'Bei Vinted einloggen' },
    { n: 3 as const, title: 'Abgleich', sub: 'Daten übernehmen' },
    { n: 4 as const, title: 'Fertig', sub: 'Sofort einsatzbereit' },
  ];
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private cloudToastId: number | null = null;
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private dialogRevision = 0;
  private destroyed = false;
  private readonly checkingContext = signal<string | null>(null);
  // Beim Neuladen ist der Zugriff kurz unbekannt; der bestätigte Dialogkontext bleibt bestehen.
  private readonly canKeepDialogOpen = computed(
    () =>
      !this.workspace.currentWorkspace()?.archived_at &&
      (this.store.canManage() || this.store.loading()),
  );
  readonly checkingCloud = computed(
    () => this.canKeepDialogOpen() && this.checkingContext() === this.context(),
  );
  readonly platforms = [{ value: 'vinted', label: 'Vinted' }];
  readonly connectionMethods = computed(() => [
    { value: 'local', label: 'Lokale Erweiterung' },
    ...(this.cloud.canSetup() ? [{ value: 'cloud', label: 'Cloudbrowser' }] : []),
  ]);
  private readonly context = computed(() =>
    JSON.stringify([this.auth.currentUser()?.id, this.workspace.currentWorkspace()?.id]),
  );
  private readonly dialogState = signal<{
    context: string;
    connectionId: string | null;
    mode: 'create' | 'rename' | 'login' | 'local_login' | 'delete';
    newAccount: boolean;
    cloudSetupId?: string;
    resumeCloudSetup?: boolean;
    /** Neues Vinted-Konto in der Cloud registrieren. */
    registration?: boolean;
  } | null>(null);
  readonly dialog = computed(() =>
    this.canKeepDialogOpen() && this.dialogState()?.context === this.context()
      ? this.dialogState()
      : null,
  );
  readonly dialogConnection = computed(
    () =>
      this.store.connections().find((item) => item.connectionId === this.dialog()?.connectionId) ??
      null,
  );
  readonly name = new FormControl('', {
    nonNullable: true,
    validators: [
      Validators.required,
      Validators.maxLength(120),
      Validators.pattern(/^(?!\s*$)[^\p{Cc}]+$/u),
    ],
  });
  readonly connectionMethod = new FormControl<'local' | 'cloud'>('local', { nonNullable: true });
  private methodSelectedExplicitly = false;
  readonly selectedMethod = toSignal(this.connectionMethod.valueChanges, {
    initialValue: this.connectionMethod.value,
  });
  readonly activeWizardStep = computed<1 | 2 | 3 | 4>(() => {
    if (this.checkingCloud()) return 2;
    const current = this.dialog();
    if (!current || current.mode === 'create') return 1;
    if (current.mode === 'local_login') return 2;
    if (current.mode === 'login') return this.loginWizardStep();
    return 1;
  });
  readonly showWizardRail = computed(() => {
    if (this.loginPreviewActive()) return false;
    if (this.checkingCloud()) return true;
    const current = this.dialog();
    return (
      current !== null &&
      (current.mode === 'create' || current.mode === 'login' || current.mode === 'local_login')
    );
  });
  readonly modalOpen = computed(() => this.checkingCloud() || this.dialog() !== null);
  readonly modalTitle = computed(() => {
    if (this.checkingCloud()) return 'Cloud-Anmeldung wird vorbereitet';
    const currentDialog = this.dialog();
    if (!currentDialog) return '';
    if (currentDialog.mode === 'rename') return 'Kontoverbindung umbenennen';
    if (currentDialog.mode === 'delete') return 'Vinted-Verknüpfung entfernen';
    if (
      (currentDialog.mode === 'login' || currentDialog.mode === 'local_login') &&
      !currentDialog.newAccount
    )
      return `Vinted-Anmeldung – ${this.dialogConnection()?.displayName ?? ''}`;
    if (currentDialog.registration) return 'Neues Vinted-Konto registrieren';
    return 'Vinted-Konto hinzufügen';
  });
  readonly modalSubtitle = computed(() => {
    if (this.checkingCloud()) return '';
    const currentDialog = this.dialog();
    if (
      currentDialog?.mode === 'login' &&
      this.dialogConnection()?.status !== 'connected' &&
      !this.loginPreviewActive() &&
      this.loginWizardStep() === 2
    ) {
      return currentDialog.registration
        ? 'Registriere Dein neues Vinted-Konto'
        : 'Melde Dich an, um Dein Vinted-Konto zu verbinden';
    }
    return '';
  });
  readonly modalSize = computed<'sm' | 'xl' | '2xl'>(() => {
    if (this.checkingCloud()) return 'xl';
    const currentDialog = this.dialog();
    if (!currentDialog) return 'sm';
    if (currentDialog.mode === 'login') return this.loginPreviewActive() ? '2xl' : 'xl';
    if (currentDialog.mode === 'create' || currentDialog.mode === 'local_login') return 'xl';
    return 'sm';
  });
  readonly modalHasFooter = computed(() => {
    if (this.checkingCloud()) return false;
    const currentDialog = this.dialog();
    return (
      currentDialog !== null &&
      currentDialog.mode !== 'login' &&
      currentDialog.mode !== 'local_login'
    );
  });
  readonly form = new FormGroup({ name: this.name, connectionMethod: this.connectionMethod });
  readonly submitted = signal(false);
  readonly controlsDisabled = computed(
    () => this.store.loading() || !this.store.canManage() || this.store.busy() || this.cloud.busy(),
  );
  readonly creationBlocked = computed(
    () =>
      this.dialog()?.mode === 'create' &&
      (this.store.remainingSlots() === 0 ||
        (this.selectedMethod() === 'local' && this.extension.localAccount() != null)),
  );

  constructor() {
    effect(() => {
      if (this.controlsDisabled()) this.form.disable({ emitEvent: false });
      else this.form.enable({ emitEvent: false });
    });
    effect(() => {
      const context = this.context();
      if (
        (this.dialogState() || this.checkingContext()) &&
        (!this.canKeepDialogOpen() ||
          (this.dialogState() && this.dialogState()?.context !== context) ||
          (this.checkingContext() && this.checkingContext() !== context))
      )
        this.closeDialog();
    });
    effect(() => {
      if (
        this.dialog()?.mode === 'create' &&
        !this.methodSelectedExplicitly &&
        this.cloud.canSetup() &&
        this.connectionMethod.value !== 'cloud'
      ) {
        this.connectionMethod.setValue('cloud');
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.dialogRevision++;
    });
  }
  openDialog(connection?: MarketplaceConnection, method?: 'local' | 'cloud'): void {
    if (this.controlsDisabled()) return;
    if (connection && !this.hasConnection(connection)) return;
    this.dialogRevision++;
    this.checkingContext.set(null);
    this.cloud.clearError();
    this.name.reset(connection?.displayName ?? '');
    const resolvedMethod: 'local' | 'cloud' =
      method ?? (!connection && this.cloud.canSetup() ? 'cloud' : 'local');
    this.methodSelectedExplicitly = method !== undefined;
    this.connectionMethod.reset(resolvedMethod);
    if (!connection && resolvedMethod === 'local') this.extension.checkInstallation();
    this.submitted.set(false);
    this.store.clearMutationError();
    this.dialogState.set({
      context: this.context(),
      connectionId: connection?.connectionId ?? null,
      mode: connection ? 'rename' : 'create',
      newAccount: !connection,
    });
  }
  /** Die Registrierung eines neuen Vinted-Kontos erfolgt in der Cloud. */
  openRegistration(): void {
    if (this.controlsDisabled() || !this.cloud.canSetup()) return;
    this.openDialog(undefined, 'cloud');
    const dialog = this.dialogState();
    if (dialog?.mode === 'create') this.dialogState.set({ ...dialog, registration: true });
  }
  openLocalLogin(connection: MarketplaceConnection): void {
    if (
      this.controlsDisabled() ||
      !this.hasConnection(connection) ||
      connection.status === 'paused' ||
      connection.status === 'blocked'
    )
      return;
    this.dialogRevision++;
    this.dialogState.set({
      context: this.context(),
      connectionId: connection.connectionId,
      mode: 'local_login',
      newAccount: false,
    });
  }
  async openLogin(connection: MarketplaceConnection): Promise<void> {
    if (
      this.controlsDisabled() ||
      !this.hasConnection(connection) ||
      connection.status === 'paused' ||
      connection.status === 'blocked'
    )
      return;
    const context = this.context();
    const revision = ++this.dialogRevision;
    if (connection.executionMode === 'local') {
      if (this.embedded())
        this.dialogState.set({
          context,
          connectionId: connection.connectionId,
          mode: 'local_login',
          newAccount: false,
        });
      else
        await this.router.navigate(['/marketplaces/vinted/local-connect', connection.connectionId]);
      return;
    }
    this.store.clearMutationError();
    await this.store.selectConnection(connection.connectionId);
    if (
      !this.isCurrent(context, revision) ||
      this.store.selectedConnection()?.connectionId !== connection.connectionId
    )
      return;
    this.cloudPrepareStep.set(1);
    this.checkingContext.set(context);
    try {
      const prepared = await this.cloud.prepareLogin(connection.connectionId);
      if (
        !this.isCurrent(context, revision) ||
        this.store.selectedConnection()?.connectionId !== connection.connectionId
      )
        return;
      if (!prepared || (prepared.status !== 'normal' && prepared.status !== 'ready')) {
        const message = this.cloud.error();
        if (message && !this.cloud.blockedBySubscriptionChange()) {
          if (this.cloudToastId !== null) this.toast.dismiss(this.cloudToastId);
          this.cloudToastId = this.toast.error('Anmeldung nicht verfügbar', message);
          this.cloud.clearError();
        }
        return;
      }
      if (!(await this.finishCloudPrepareSteps(context, revision))) return;
      if (this.store.selectedConnection()?.connectionId !== connection.connectionId) return;
      this.dialogState.set({
        context,
        connectionId: connection.connectionId,
        mode: 'login',
        newAccount: false,
        ...(prepared.status === 'ready'
          ? { cloudSetupId: prepared.setup.setupId, resumeCloudSetup: true }
          : {}),
      });
    } finally {
      if (!this.destroyed && revision === this.dialogRevision) {
        this.checkingContext.set(null);
        this.cloudPrepareStep.set(1);
      }
    }
  }
  openDelete(connection: MarketplaceConnection): void {
    if (this.controlsDisabled() || !this.hasConnection(connection)) return;
    this.dialogRevision++;
    this.store.clearMutationError();
    this.dialogState.set({
      context: this.context(),
      connectionId: connection.connectionId,
      mode: 'delete',
      newAccount: false,
    });
  }
  async confirmDelete(): Promise<void> {
    if (this.controlsDisabled()) return;
    const dialog = this.dialog();
    if (!dialog || dialog.mode !== 'delete' || !dialog.connectionId || this.store.busy()) return;
    if ((await this.store.deleteConnection(dialog.connectionId)) && this.dialogState() === dialog)
      this.closeDialog();
  }
  closeDialog(): void {
    void this.cloud.cancel();
    this.resetDialog();
  }

  finishCloudDialog(setupId: string): void {
    const dialog = this.dialog();
    if (
      dialog?.mode !== 'login' ||
      (!dialog.newAccount && !dialog.resumeCloudSetup) ||
      dialog.cloudSetupId !== setupId
    )
      return;
    this.cloud.releaseCompletedSetup(setupId);
    this.resetDialog();
  }

  selectConnectionMethod(method: 'local' | 'cloud'): void {
    if (this.controlsDisabled()) return;
    if (method === 'cloud' && !this.cloud.canSetup()) return;
    this.methodSelectedExplicitly = true;
    this.connectionMethod.setValue(method);
    if (method === 'local') this.extension.checkInstallation();
  }

  finishOnboarding(): void {
    this.resetDialog();
  }

  private resetDialog(): void {
    this.dialogRevision++;
    this.checkingContext.set(null);
    this.loginPreviewActive.set(false);
    this.loginWizardStep.set(2);
    this.dialogState.set(null);
    this.name.reset();
    this.submitted.set(false);
  }
  async save(): Promise<void> {
    if (this.controlsDisabled()) return;
    this.submitted.set(true);
    const dialog = this.dialog();
    if (
      !dialog ||
      dialog.mode === 'login' ||
      dialog.mode === 'local_login' ||
      dialog.mode === 'delete' ||
      this.name.invalid ||
      this.store.busy() ||
      this.cloud.busy()
    )
      return;
    if (dialog.mode === 'create') {
      if (this.creationBlocked()) return;
      if (this.connectionMethod.value === 'local' && !dialog.registration) {
        const connectionId = await this.store.createConnection(this.name.value);
        if (!connectionId || this.dialog() !== dialog || !this.store.canManage()) return;
        if (this.embedded()) this.dialogState.set({ ...dialog, connectionId, mode: 'local_login' });
        else {
          this.closeDialog();
          await this.router.navigate(['/marketplaces/vinted/local-connect', connectionId]);
        }
        return;
      }
      await this.beginCloud({ displayName: this.name.value.trim() }, dialog);
      return;
    }
    if (
      dialog.connectionId &&
      (await this.store.renameConnection(dialog.connectionId, this.name.value)) &&
      this.dialog() === dialog
    )
      this.closeDialog();
  }

  connectionCreated(connectionId: string): void {
    const dialog = this.dialog();
    if (dialog?.mode === 'login' && dialog.newAccount && !dialog.connectionId)
      this.dialogState.set({ ...dialog, connectionId });
  }

  async upgrade(connection: MarketplaceConnection): Promise<void> {
    if (
      !this.store.canManage() ||
      !this.hasConnection(connection) ||
      connection.status === 'paused' ||
      connection.status === 'blocked' ||
      !this.cloud.canSetup() ||
      this.store.busy() ||
      this.cloud.busy()
    )
      return;
    await this.beginCloud(
      { connectionId: connection.connectionId },
      {
        context: this.context(),
        connectionId: connection.connectionId,
        mode: 'login',
        newAccount: false,
      },
    );
  }
  private async beginCloud(
    target: { connectionId: string } | { displayName: string },
    dialog: NonNullable<ReturnType<typeof this.dialog>>,
  ): Promise<void> {
    if (this.controlsDisabled()) return;
    const context = this.context();
    const revision = ++this.dialogRevision;
    this.cloudPrepareStep.set(1);
    this.checkingContext.set(context);
    try {
      const setup = await this.cloud.begin(target);
      if (!this.isCurrent(context, revision)) return;
      // Ohne offenen Dialog gibt es keinen Bereich für eine Inline-Meldung.
      const message = this.cloud.error();
      if (!setup && message && !this.dialog() && !this.cloud.blockedBySubscriptionChange()) {
        if (this.cloudToastId !== null) this.toast.dismiss(this.cloudToastId);
        this.cloudToastId = this.toast.error(
          message === CLOUD_PURCHASE_PENDING_MESSAGE
            ? 'Cloud-Konto wird noch eingerichtet'
            : 'Wechsel zur Cloud nicht möglich',
          message,
        );
        this.cloud.clearError();
      }
      if (setup?.state === 'completed') {
        this.dialogState.set(null);
        if (!this.embedded()) await this.router.navigate(['/marketplaces/vinted/overview']);
        return;
      }
      if (setup) {
        if (!(await this.finishCloudPrepareSteps(context, revision))) return;
        this.dialogState.set({
          ...dialog,
          connectionId: setup.connectionId,
          mode: 'login',
          cloudSetupId: setup.setupId,
        });
      }
    } finally {
      if (!this.destroyed && revision === this.dialogRevision) {
        this.checkingContext.set(null);
        this.cloudPrepareStep.set(1);
      }
    }
  }
  /** Lässt die drei Vorbereitungsschritte kurz nacheinander sichtbar abschließen, statt abrupt zu springen. */
  private async finishCloudPrepareSteps(context: string, revision: number): Promise<boolean> {
    const reducedMotion =
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stepDelaysMs: readonly { step: 2 | 3 | 4; delayMs: number }[] = reducedMotion
      ? [{ step: 4, delayMs: 0 }]
      : [
          { step: 2, delayMs: 240 },
          { step: 3, delayMs: 260 },
          { step: 4, delayMs: 220 },
        ];
    for (const { step, delayMs } of stepDelaysMs) {
      this.cloudPrepareStep.set(step);
      if (delayMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      if (!this.isCurrent(context, revision)) return false;
    }
    return true;
  }
  private isCurrent(context: string, revision: number): boolean {
    return (
      !this.destroyed &&
      this.store.canManage() &&
      context === this.context() &&
      revision === this.dialogRevision
    );
  }
  private hasConnection(connection: MarketplaceConnection): boolean {
    return this.store
      .connections()
      .some(
        (existing) =>
          existing.connectionId === connection.connectionId &&
          existing.workspaceId === connection.workspaceId,
      );
  }
}
