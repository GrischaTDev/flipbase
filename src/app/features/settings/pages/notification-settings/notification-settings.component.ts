import { hasSettingsChanges } from '../../models/settings-form-changes';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  resource,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import {
  LucideSave,
  LucideBellOff,
  LucideBellRing,
  LucideCircleAlert,
  LucideDynamicIcon,
  LucideHeart,
  LucideInfo,
  LucideLink2Off,
  LucideMessageCircle,
  LucidePackage,
  LucideSend,
  LucideStar,
  LucideVolume2,
  type LucideIconInput,
} from '@lucide/angular';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import {
  NotificationSoundKind,
  NotificationSoundService,
} from '../../../../core/services/notification-sound.service';
import { WebPushService } from '../../../../core/services/web-push.service';
import { WebhookService } from '../../../../core/services/webhook.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { WebPushCategory, WebPushDeviceStatus } from '../../../../core/models/web-push.models';

type WebhookChannel = 'discord' | 'telegram' | 'custom';

@Component({
  selector: 'app-notification-settings',
  imports: [
    ReactiveFormsModule,
    LucideDynamicIcon,
    CustomCheckboxComponent,
    TextFieldComponent,
    ButtonComponent,
    CardComponent,
  ],
  templateUrl: './notification-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class NotificationSettingsComponent {
  readonly saveIcon = LucideSave;
  readonly webPushService = inject(WebPushService);
  readonly webhookService = inject(WebhookService);
  private readonly workspaceService = inject(WorkspaceService);
  readonly teamAccount = computed(() => this.workspaceService.currentRole?.() === 'member');
  readonly teamCategories = [
    { key: 'listings', label: 'Fehlgeschlagene Inserate', icon: LucideCircleAlert },
    { key: 'sales', label: 'Verkäufe und Versand', icon: LucidePackage },
    { key: 'messages', label: 'Nachrichten', icon: LucideMessageCircle },
    { key: 'favorites', label: 'Favoriten', icon: LucideHeart },
    { key: 'feedback', label: 'Bewertungen', icon: LucideStar },
  ];
  readonly muted = resource({
    params: () => (this.teamAccount() ? this.workspaceService.currentWorkspace()?.id : undefined),
    loader: ({ params }) => this.workspaceService.teamNotificationSettings(params),
  });
  readonly savingTeam = signal(false);
  async toggleTeam(key: string, enabled: boolean): Promise<void> {
    const id = this.workspaceService.currentWorkspace()?.id;
    if (!id || !this.muted.hasValue() || this.savingTeam()) return;
    const muted = this.muted.value();
    this.savingTeam.set(true);
    try {
      this.muted.set(
        await this.workspaceService.teamNotificationSettings(
          id,
          enabled ? muted.filter((k) => k !== key) : [...muted, key],
        ),
      );
    } catch {
      this.toast.error('Deine Auswahl konnte nicht gespeichert werden.');
    } finally {
      this.savingTeam.set(false);
    }
  }
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly soundService = inject(NotificationSoundService);
  private readonly destroyRef = inject(DestroyRef);
  readonly activeBellIcon = LucideBellRing;
  readonly inactiveBellIcon = LucideBellOff;
  readonly sendIcon = LucideSend;
  readonly volumeIcon = LucideVolume2;
  readonly infoIcon = LucideInfo;
  readonly showPushHelp = signal(false);
  readonly toggleHelp = (visible: boolean) => !visible;
  readonly pushNeedsAttention = computed(() =>
    ['disabled', 'pending', 'revoke_pending', 'error'].includes(this.webPushService.deviceStatus()),
  );
  readonly pushCategories: { key: WebPushCategory; label: string; icon: LucideIconInput }[] = [
    { key: 'message', label: 'Nachrichten und Statusmeldungen', icon: LucideMessageCircle },
    { key: 'order', label: 'Neue Bestellungen', icon: LucidePackage },
    { key: 'favorite', label: 'Neue Favoriten für deine Vinted-Inserate', icon: LucideHeart },
    {
      key: 'connection',
      label: 'Kontoverbindung braucht deine Anmeldung',
      icon: LucideLink2Off,
    },
  ];
  readonly webhookChannels = [
    {
      key: 'discord',
      label: 'Discord',
      switchLabel: 'Discord Webhook aktivieren',
      testLabel: 'Discord-Test senden',
      enabledControl: 'discordEnabled',
      credentialsFlag: 'hasDiscordCredentials',
      fields: [
        {
          control: 'discordWebhookUrl',
          label: 'Discord Webhook-URL',
          placeholder: 'https://discord.com/api/webhooks/...',
          secret: true,
        },
      ],
    },
    {
      key: 'telegram',
      label: 'Telegram',
      switchLabel: 'Telegram Bot aktivieren',
      testLabel: 'Telegram-Test senden',
      enabledControl: 'telegramEnabled',
      credentialsFlag: 'hasTelegramCredentials',
      fields: [
        {
          control: 'telegramBotToken',
          label: 'Telegram Bot Token',
          placeholder: '',
          secret: true,
        },
        { control: 'telegramChatId', label: 'Chat-ID', placeholder: '', secret: false },
      ],
    },
    {
      key: 'custom',
      label: 'Eigener Webhook',
      switchLabel: 'Eigener Webhook aktivieren',
      testLabel: 'Webhook testen',
      enabledControl: 'customWebhookEnabled',
      credentialsFlag: 'hasCustomWebhookCredentials',
      fields: [
        {
          control: 'customWebhookUrl',
          label: 'Webhook-URL',
          placeholder: 'https://',
          secret: true,
        },
      ],
    },
  ] as const;
  readonly pushStatusText = computed(() => {
    const labels: Record<WebPushDeviceStatus, string> = {
      unsupported: 'Dieser Browser unterstützt Push nicht.',
      home_app_required: 'Starte die Home-Bildschirm-App, um Push zu aktivieren.',
      permission_required: 'Dieses Gerät ist noch nicht aktiviert.',
      denied: 'Die Browserfreigabe wurde abgelehnt.',
      checking: 'Push wird geprüft …',
      disabled: 'Push ist derzeit nicht freigegeben.',
      ready: 'Dieses Gerät kann aktiviert werden.',
      registering: 'Push wird aktiviert …',
      pending: 'Bitte bestätige deine Auswahl mit „Push aktivieren“.',
      active: 'Dieses Gerät ist für Push aktiviert.',
      revoke_pending: 'Die Deaktivierung wird abgeschlossen, sobald du online bist.',
      error: 'Push konnte nicht geprüft werden. Versuche es erneut.',
    };
    return labels[this.webPushService.deviceStatus()];
  });
  readonly webhookForm = new FormGroup({
    discordEnabled: new FormControl(this.webhookService.config().discordEnabled),
    discordWebhookUrl: new FormControl(this.webhookService.config().discordWebhookUrl || ''),
    telegramEnabled: new FormControl(this.webhookService.config().telegramEnabled),
    telegramBotToken: new FormControl(this.webhookService.config().telegramBotToken || ''),
    telegramChatId: new FormControl(this.webhookService.config().telegramChatId || ''),
    customWebhookEnabled: new FormControl(this.webhookService.config().customWebhookEnabled),
    customWebhookUrl: new FormControl(this.webhookService.config().customWebhookUrl || ''),
    notifyOnSale: new FormControl(this.webhookService.config().notifyOnSale),
    notifyOnPurchase: new FormControl(this.webhookService.config().notifyOnPurchase),
    soundEnabled: new FormControl(this.webhookService.config().soundEnabled),
    saleSoundEnabled: new FormControl(
      this.webhookService.config().saleSoundEnabled ?? this.webhookService.config().soundEnabled,
    ),
  });
  readonly isLoadingWorkspaceConfig = signal(true);
  readonly isSavingWebhookConfig = signal(false);
  readonly isTestingWebhook = signal(false);
  readonly isTestingPush = signal(false);
  readonly supportsSaleSound = computed(() => {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    return (
      !!workspaceId &&
      this.webhookService.loadedWorkspaceId() === workspaceId &&
      this.webhookService.supportsSaleSound()
    );
  });
  private saveRequestId = 0;
  private saveWorkspaceId: string | null = null;
  constructor() {
    this.destroyRef.onDestroy(() => this.soundService.cancelPreview());
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
      if (workspaceId !== this.saveWorkspaceId) {
        this.soundService.cancelPreview();
        this.saveWorkspaceId = workspaceId;
        this.saveRequestId += 1;
        this.isSavingWebhookConfig.set(false);
      }
      const value =
        workspaceId && this.webhookService.loadedWorkspaceId() === workspaceId
          ? this.webhookService.config()
          : null;
      this.webhookForm.reset(
        {
          discordEnabled: value?.discordEnabled ?? false,
          telegramEnabled: value?.telegramEnabled ?? false,
          customWebhookEnabled: value?.customWebhookEnabled ?? false,
          notifyOnSale: value?.notifyOnSale ?? true,
          notifyOnPurchase: value?.notifyOnPurchase ?? true,
          soundEnabled: value?.soundEnabled ?? true,
          saleSoundEnabled: value?.saleSoundEnabled ?? value?.soundEnabled ?? true,
          discordWebhookUrl: '',
          telegramBotToken: '',
          telegramChatId: '',
          customWebhookUrl: '',
        },
        { emitEvent: false, overwriteDefaultValue: true },
      );
      this.isLoadingWorkspaceConfig.set(workspaceId !== null && !value);
    });
  }
  async onPreviewSound(kind: NotificationSoundKind): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    const result = await this.soundService.preview(kind);
    if (
      result === false &&
      !this.destroyRef.destroyed &&
      workspaceId === this.workspaceService.currentWorkspace()?.id
    ) {
      this.toast.error('Der Ton konnte nicht abgespielt werden.');
    }
  }
  async onRequestPushPermission(): Promise<void> {
    const granted = await this.webPushService.requestPermission();
    if (granted) this.toast.success('Dieses Gerät wurde für Push aktiviert.');
    else
      this.toast.error(
        'Dieses Gerät konnte nicht aktiviert werden.',
        this.webPushService.deviceMessage() || 'Prüfe die Browserfreigabe und versuche es erneut.',
      );
  }
  async onTestWebPush(): Promise<void> {
    this.isTestingPush.set(true);
    const sent = await this.webPushService.sendTestNotification();
    this.isTestingPush.set(false);
    if (sent) this.toast.success('Test zur Zustellung übergeben.');
    else
      this.toast.error(
        'Test konnte nicht zur Zustellung übergeben werden.',
        this.webPushService.deviceMessage() || 'Bitte versuche es erneut.',
      );
  }
  async onDeactivateDevice(): Promise<void> {
    try {
      if (await this.webPushService.deactivateDevice())
        this.toast.success('Dieses Gerät wurde deaktiviert.');
      else this.toast.info('Deaktivierung noch ausstehend.', this.webPushService.deviceMessage());
    } catch {
      this.toast.error('Die Deaktivierung konnte nicht lokal gesichert werden.');
    }
  }
  async onToggleCategory(category: WebPushCategory, enabled: boolean): Promise<void> {
    const categories = this.webPushService
      .categories()
      .filter((candidate) => candidate !== category);
    if (enabled) categories.push(category);
    if (!this.webPushService.isActive()) {
      this.webPushService.selectCategories(categories);
      return;
    }
    if (await this.webPushService.saveCategories(categories))
      this.toast.success('Push-Kategorien wurden gespeichert.');
    else
      this.toast.error(
        'Push-Kategorien konnten nicht gespeichert werden.',
        this.webPushService.deviceMessage(),
      );
  }
  get canSaveWebhooks(): boolean {
    return (
      !this.isLoadingWorkspaceConfig() &&
      !this.isSavingWebhookConfig() &&
      this.webhookForm.valid &&
      hasSettingsChanges(this.webhookForm.controls)
    );
  }
  async onSaveWebhookConfig(): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || !this.canSaveWebhooks) return;
    const requestId = ++this.saveRequestId;
    this.isSavingWebhookConfig.set(true);
    try {
      const result = await this.saveWebhookConfig();
      if (!this.isCurrentSave(requestId, workspaceId)) return;
      if (result.error || !result.data) {
        const error = result.error ?? new Error('Keine bestätigte Webhook-Konfiguration.');
        if (!result.reportedBySyncStatus)
          this.toast.error('Webhook-Konfiguration konnte nicht gespeichert werden.', error.message);
        return;
      }
      this.toast.success('Webhook-Konfiguration wurde gespeichert.');
    } catch (reason: unknown) {
      if (!this.isCurrentSave(requestId, workspaceId)) return;
      const error = reason instanceof Error ? reason : new Error('Unbekannter Fehler');
      if (!this.syncStatus.isCentrallyReported(error))
        this.toast.error('Webhook-Konfiguration konnte nicht gespeichert werden.', error.message);
    } finally {
      if (this.isCurrentSave(requestId, workspaceId)) this.isSavingWebhookConfig.set(false);
    }
  }
  async testWebhook(channel: WebhookChannel): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || this.isLoadingWorkspaceConfig()) return;
    this.isTestingWebhook.set(true);
    try {
      const configResult = await this.saveWebhookConfig();
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
      if (configResult.error || !configResult.data) {
        if (!configResult.reportedBySyncStatus)
          this.toast.error(
            'Webhook-Konfiguration konnte nicht gespeichert werden.',
            configResult.error?.message,
          );
        return;
      }
      const result = await this.webhookService.sendTestNotification(channel);
      if (result.success) this.toast.success('Test-Webhook wurde versendet.');
      else this.toast.error('Test-Webhook konnte nicht versendet werden.', result.message);
    } catch (reason: unknown) {
      const error = reason instanceof Error ? reason : new Error('Unbekannter Fehler');
      if (!this.syncStatus.isCentrallyReported(error))
        this.toast.error('Test-Webhook konnte nicht versendet werden.', error.message);
    } finally {
      this.isTestingWebhook.set(false);
    }
  }
  async clearWebhookCredentials(channel: WebhookChannel): Promise<void> {
    const result = await this.webhookService.updateConfig({ clearCredentials: [channel] });
    if (result.error) this.toast.error('Zugangsdaten konnten nicht gelöscht werden.');
    else this.toast.success('Zugangsdaten wurden gelöscht.');
  }
  private saveWebhookConfig(): ReturnType<WebhookService['updateConfig']> {
    const value = this.webhookForm.getRawValue();
    return this.webhookService.updateConfig({
      discordEnabled: !!value.discordEnabled,
      discordWebhookUrl: value.discordWebhookUrl?.trim() || '',
      telegramEnabled: !!value.telegramEnabled,
      telegramBotToken: value.telegramBotToken?.trim() || '',
      telegramChatId: value.telegramChatId?.trim() || '',
      customWebhookEnabled: !!value.customWebhookEnabled,
      customWebhookUrl: value.customWebhookUrl?.trim() || '',
      notifyOnSale: !!value.notifyOnSale,
      notifyOnPurchase: !!value.notifyOnPurchase,
      soundEnabled: !!value.soundEnabled,
      ...(this.supportsSaleSound() ? { saleSoundEnabled: !!value.saleSoundEnabled } : {}),
    });
  }
  private isCurrentSave(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.saveRequestId &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }
}
