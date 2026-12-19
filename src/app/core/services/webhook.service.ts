import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { WebhookConfig, AppNotification, AppNotificationType } from '../models/webhook.models';
import { Sale, Purchase, EINKAUFSART_BEZEICHNUNG } from '../models/flipbase.models';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';
import { LoggerService } from './logger.service';
import { SyncStatusService } from './sync-status.service';
import { Tables } from '../models/supabase.types';
import { NotificationSoundService } from './notification-sound.service';

const STORAGE_KEY_CONFIG = 'flipbase_webhook_config';

function createDefaultWebhookConfig(): WebhookConfig {
  return {
    discordEnabled: false,
    discordWebhookUrl: '',
    telegramEnabled: false,
    telegramBotToken: '',
    telegramChatId: '',
    customWebhookEnabled: false,
    customWebhookUrl: '',
    notifyOnSale: true,
    notifyOnPurchase: true,
    notifyOnLowMargin: true,
    soundEnabled: true,
    saleSoundEnabled: true,
  };
}

export interface WebhookMutationResult<T> {
  readonly data: T | null;
  readonly error: Error | null;
  readonly reportedBySyncStatus: boolean;
}

/**
 * Betrag in deutscher Schreibweise: 21,98 statt 21.98.
 *
 * `toFixed` schreibt immer mit Punkt. In einer deutschen Oberflaeche sah die
 * Meldung damit aus wie aus einem anderen Programm - ueberall sonst formatiert
 * die CurrencyPipe mit Komma.
 */
function euro(betrag: number): string {
  return betrag.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {}
  return null;
}

@Injectable({
  providedIn: 'root',
})
export class WebhookService {
  private readonly supabase = inject(SupabaseService, { optional: true });
  private readonly syncStatus = inject(SyncStatusService, { optional: true });
  // Faellt auf eine eigene Instanz zurueck, damit Dienste auch ausserhalb
  // eines Injektionskontexts nutzbar bleiben - so erzeugen die Tests sie.
  private readonly logger = inject(LoggerService, { optional: true }) ?? new LoggerService();
  private readonly workspaceService = inject(WorkspaceService, { optional: true });
  private readonly notificationSounds = inject(NotificationSoundService, { optional: true });

  readonly config = signal<WebhookConfig>(createDefaultWebhookConfig());
  readonly notifications = signal<AppNotification[]>([]);
  readonly loadedWorkspaceId = signal<string | null>(null);
  readonly supportsSaleSound = signal(false);
  private loadVersion = 0;
  private failedWorkspaceId: string | null = null;

  readonly unreadCount = computed(() => this.notifications().filter((n) => !n.read).length);

  constructor() {
    // Alte Browserkopien enthalten Zugangsdaten und sind nicht an einen Workspace gebunden.
    try {
      getStorage()?.removeItem(STORAGE_KEY_CONFIG);
    } catch {
      // Gesperrter Browserspeicher wird weder gelesen noch erneut beschrieben.
    }

    // Hinweis: effect() benoetigt einen ChangeDetectionScheduler. Die
    // Service-Tests erzeugen die Dienste noch mit einem blanken Injector, in
    // dem dieser fehlt. Bis die Testumgebung auf TestBed mit jsdom
    // umgestellt ist, bleibt dieser Schutz noetig - ohne ihn schlagen 39 Tests
    // fehl. Danach ersatzlos entfernen.
    try {
      effect(() => {
        const ws = this.workspaceService?.currentWorkspace();
        void this.loadFromSupabase(ws?.id ?? '');
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }

    if (
      this.supabase &&
      this.workspaceService &&
      typeof window !== 'undefined' &&
      typeof document !== 'undefined'
    ) {
      const retryLoad = () => {
        const workspaceId = this.failedWorkspaceId;
        if (workspaceId && this.isCurrentWorkspace(workspaceId) && !this.loadedWorkspaceId())
          void this.loadFromSupabase(workspaceId);
      };
      const resume = () => {
        if (document.visibilityState === 'visible') retryLoad();
      };
      window.addEventListener('online', retryLoad);
      window.addEventListener('pageshow', resume);
      document.addEventListener('visibilitychange', resume);
      inject(DestroyRef).onDestroy(() => {
        this.loadVersion++;
        window.removeEventListener('online', retryLoad);
        window.removeEventListener('pageshow', resume);
        document.removeEventListener('visibilitychange', resume);
      });
    }
  }

  async loadFromSupabase(workspaceId: string): Promise<void> {
    // Ein weiterer Wiederaufnahmeversuch wird erst nach einem erneuten Fehler nötig.
    this.failedWorkspaceId = null;
    const requestedWorkspaceId = workspaceId.trim();
    const loadVersion = (this.loadVersion ?? 0) + 1;
    this.loadVersion = loadVersion;
    if (
      !requestedWorkspaceId ||
      this.workspaceService?.currentRole?.() === 'member' ||
      this.workspaceService?.currentRole?.() === 'accountant'
    ) {
      this.resetWorkspaceData();
      return;
    }
    if (!this.isCurrentWorkspace(requestedWorkspaceId)) return;
    if (!this.supabase) {
      this.loadedWorkspaceId.set(requestedWorkspaceId);
      return;
    }
    this.resetWorkspaceData();

    try {
      const [cfgRes, notifRes] = await Promise.all([
        this.supabase.client.functions.invoke<WebhookConfig>('webhook-dispatch', {
          body: { action: 'read', workspaceId: requestedWorkspaceId },
        }),
        this.supabase.client
          .from('app_notifications')
          .select('*')
          .eq('workspace_id', requestedWorkspaceId)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);

      if (!this.isCurrentLoad(requestedWorkspaceId, loadVersion)) return;
      if (cfgRes.error || notifRes.error) throw cfgRes.error ?? notifRes.error;

      if (cfgRes.data) {
        this.supportsSaleSound.set(typeof cfgRes.data.saleSoundEnabled === 'boolean');
        this.config.set(this.publicConfig(cfgRes.data));
      }

      const mapped: AppNotification[] = (
        (notifRes.data ?? []) as Tables<'app_notifications'>[]
      ).map((n) => ({
        id: n.id,
        type: n.type as AppNotificationType,
        title: n.title,
        message: n.message,
        timestamp: n.created_at,
        read: n.read,
        link: n.link || undefined,
      }));
      this.notifications.set(mapped);
      this.loadedWorkspaceId.set(requestedWorkspaceId);
    } catch (err) {
      if (this.isCurrentLoad(requestedWorkspaceId, loadVersion)) {
        this.failedWorkspaceId = requestedWorkspaceId;
        this.logger.error('Verbindungsfehler beim Laden der Benachrichtigungen:', err);
      }
    }
  }

  private resetWorkspaceData(): void {
    this.supportsSaleSound.set(false);
    this.config.set(createDefaultWebhookConfig());
    this.notifications.set([]);
    this.loadedWorkspaceId.set(null);
  }

  private isCurrentWorkspace(workspaceId: string): boolean {
    return !this.workspaceService || this.workspaceService.currentWorkspace()?.id === workspaceId;
  }

  private isCurrentLoad(workspaceId: string, loadVersion: number): boolean {
    return this.loadVersion === loadVersion && this.isCurrentWorkspace(workspaceId);
  }

  async updateConfig(cfg: Partial<WebhookConfig>): Promise<WebhookMutationResult<WebhookConfig>> {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id ?? null;
    const persistent = this.istPersistenterModus();
    if (persistent && !workspaceId)
      return this.webhookFehler(
        'Speichern der Webhook-Konfiguration',
        new Error('Kein aktives Konto.'),
      );
    if (persistent && this.loadedWorkspaceId() !== workspaceId)
      return this.webhookFehler(
        'Speichern der Webhook-Konfiguration',
        new Error('Die Webhook-Konfiguration des Kontos ist noch nicht geladen.'),
      );
    let updated = this.publicConfig({ ...this.config(), ...cfg });
    if (persistent && this.supabase && workspaceId) {
      const loadVersion = this.loadVersion;
      const settings = { ...cfg };
      // Ältere Funktionsstände weisen unbekannte Einstellungen vollständig zurück.
      if (!this.supportsSaleSound()) delete settings.saleSoundEnabled;
      try {
        const { data, error } = await this.supabase.client.functions.invoke<WebhookConfig>(
          'webhook-dispatch',
          {
            body: { action: 'save', workspaceId, settings },
          },
        );
        if (error || !data)
          return this.webhookFehler(
            'Speichern der Webhook-Konfiguration',
            error ?? new Error('Keine bestätigte Webhook-Konfiguration.'),
          );
        if (!this.isCurrentLoad(workspaceId, loadVersion))
          return {
            data: null,
            error: new Error(
              'Die aktive Webhook-Konfiguration wurde während des Speicherns gewechselt.',
            ),
            reportedBySyncStatus: false,
          };
        this.supportsSaleSound.set(typeof data.saleSoundEnabled === 'boolean');
        updated = this.publicConfig(data);
      } catch (error: unknown) {
        return this.webhookFehler('Speichern der Webhook-Konfiguration', error);
      }
    }
    this.config.set(updated);
    return { data: updated, error: null, reportedBySyncStatus: false };
  }

  private publicConfig(settings: WebhookConfig): WebhookConfig {
    return {
      discordEnabled: settings.discordEnabled,
      hasDiscordCredentials: settings.hasDiscordCredentials ?? false,
      telegramEnabled: settings.telegramEnabled,
      hasTelegramCredentials: settings.hasTelegramCredentials ?? false,
      customWebhookEnabled: settings.customWebhookEnabled,
      hasCustomWebhookCredentials: settings.hasCustomWebhookCredentials ?? false,
      notifyOnSale: settings.notifyOnSale,
      notifyOnPurchase: settings.notifyOnPurchase,
      notifyOnLowMargin: settings.notifyOnLowMargin,
      soundEnabled: settings.soundEnabled,
      saleSoundEnabled: settings.saleSoundEnabled ?? settings.soundEnabled,
    };
  }

  addNotification(n: Omit<AppNotification, 'id' | 'timestamp' | 'read'>): void {
    const item: AppNotification = {
      ...n,
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      read: false,
    };

    const updated = [item, ...this.notifications()].slice(0, 50);
    this.notifications.set(updated);

    const ws = this.workspaceService?.currentWorkspace();
    if (this.supabase && ws) {
      void this.schreibeMeldungInDieDatenbank(item, ws.id);
    }

    this.playNotificationSound(item.type);
  }

  playNotificationSound(type: AppNotificationType | readonly AppNotificationType[]): void {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (this.supabase && (!workspaceId || this.loadedWorkspaceId() !== workspaceId)) return;
    const config = this.config();
    const types = typeof type === 'string' ? [type] : type;
    if (types.includes('sale') && (config.saleSoundEnabled ?? config.soundEnabled))
      this.notificationSounds?.play('sale');
    else if (types.some((candidate) => candidate !== 'sale') && config.soundEnabled)
      this.notificationSounds?.play('general');
  }

  /**
   * Legt die Meldung in der Datenbank an und uebernimmt deren Kennung.
   *
   * Die Kennung wird gebraucht: Angezeigt wird zuerst die eigene Behelfskennung
   * (`notif-...`), die Spalte in der Datenbank ist aber eine UUID. Wer die
   * Meldung dann als gelesen markiert, wuerde mit der Behelfskennung nicht nur
   * ins Leere greifen, sondern einen Datenbankfehler ausloesen. Deshalb wird
   * sie nach dem Anlegen durch die echte ersetzt - dasselbe Vorgehen wie beim
   * Anlegen eines Einkaufs.
   */
  private async schreibeMeldungInDieDatenbank(
    item: AppNotification,
    workspaceId: string,
  ): Promise<void> {
    if (!this.supabase) return;
    try {
      const { data, error } = await this.supabase.client
        .from('app_notifications')
        .insert({
          workspace_id: workspaceId,
          type: item.type,
          title: item.title,
          message: item.message,
          read: false,
          link: item.link || null,
        })
        .select('id')
        .single();

      if (error) {
        this.syncStatus?.melde('Speichern der Benachrichtigung', error);
        return;
      }

      if (data?.id) {
        this.notifications.update((liste) =>
          liste.map((n) => (n.id === item.id ? { ...n, id: data.id } : n)),
        );
      }
    } catch (e: unknown) {
      this.syncStatus?.melde('Speichern der Benachrichtigung', e);
    }
  }

  /**
   * Markiert eine einzelne Meldung als gelesen.
   *
   * Frueher hat das Aufklappmenue dafuer `notif.read = true` direkt am Objekt
   * gesetzt. Das aendert zwar das Objekt, aber nicht das Signal: Der Zaehler an
   * der Glocke blieb stehen, und gespeichert wurde es weder im Browser noch in
   * der Datenbank - nach dem naechsten Laden war alles wieder ungelesen.
   */
  async markAsRead(id: string): Promise<WebhookMutationResult<AppNotification | null>> {
    const vorher = this.notifications();
    const notification = vorher.find((n) => n.id === id);
    if (!notification || notification.read) {
      return { data: notification ?? null, error: null, reportedBySyncStatus: false };
    }
    const ws = this.workspaceService?.currentWorkspace();
    if (this.istPersistenterModus() && !ws) {
      return this.webhookFehler(
        'Aktualisieren der Benachrichtigung',
        new Error('Kein aktives Konto.'),
      );
    }
    if (this.istPersistenterModus()) {
      try {
        const { error, count } = await this.supabase!.client.from('app_notifications')
          .update({ read: true }, { count: 'exact' })
          .eq('workspace_id', ws!.id)
          .eq('id', id);
        if (error || count === 0) {
          return this.webhookFehler(
            'Aktualisieren der Benachrichtigung',
            error ?? new Error('Die Benachrichtigung wurde nicht gefunden.'),
          );
        }
      } catch (error: unknown) {
        return this.webhookFehler('Aktualisieren der Benachrichtigung', error);
      }
    }
    const updatedNotification = { ...notification, read: true };
    const updated = vorher.map((n) => (n.id === id ? updatedNotification : n));
    this.notifications.set(updated);
    return { data: updatedNotification, error: null, reportedBySyncStatus: false };
  }

  /** Ohne `ids` gilt die Aktion für alle Meldungen, sonst nur für die genannten. */
  async markAllAsRead(
    ids?: readonly string[],
  ): Promise<WebhookMutationResult<readonly AppNotification[]>> {
    const vorher = this.notifications();
    const ungelesen = vorher.filter(
      (notification) => !notification.read && (!ids || ids.includes(notification.id)),
    );
    if (ungelesen.length === 0) {
      return { data: vorher, error: null, reportedBySyncStatus: false };
    }
    const ws = this.workspaceService?.currentWorkspace();
    if (this.istPersistenterModus() && !ws) {
      return this.webhookFehler(
        'Aktualisieren der Benachrichtigungen',
        new Error('Kein aktives Konto.'),
      );
    }
    if (this.istPersistenterModus()) {
      try {
        const query = this.supabase!.client.from('app_notifications')
          .update({ read: true }, { count: 'exact' })
          .eq('workspace_id', ws!.id)
          .eq('read', false);
        const { error, count } = await (ids ? query.in('id', ids) : query);
        if (error || count === 0) {
          return this.webhookFehler(
            'Aktualisieren der Benachrichtigungen',
            error ?? new Error('Keine Benachrichtigung wurde aktualisiert.'),
          );
        }
      } catch (error: unknown) {
        return this.webhookFehler('Aktualisieren der Benachrichtigungen', error);
      }
    }
    const updated = this.notifications().map((n) =>
      !ids || ids.includes(n.id) ? { ...n, read: true } : n,
    );
    this.notifications.set(updated);
    return { data: updated, error: null, reportedBySyncStatus: false };
  }

  /** Ohne `ids` wird der ganze Verlauf geleert, sonst nur die genannten Meldungen. */
  async clearNotifications(
    ids?: readonly string[],
  ): Promise<WebhookMutationResult<readonly AppNotification[]>> {
    const vorher = this.notifications().filter((n) => !ids || ids.includes(n.id));
    if (vorher.length === 0)
      return { data: this.notifications(), error: null, reportedBySyncStatus: false };
    const ws = this.workspaceService?.currentWorkspace();
    if (this.istPersistenterModus() && !ws) {
      return this.webhookFehler('Löschen der Benachrichtigungen', new Error('Kein aktives Konto.'));
    }
    if (this.istPersistenterModus()) {
      try {
        const query = this.supabase!.client.from('app_notifications')
          .delete({ count: 'exact' })
          .eq('workspace_id', ws!.id);
        const { error, count } = await (ids ? query.in('id', ids) : query);
        if (error || count === 0) {
          return this.webhookFehler(
            'Löschen der Benachrichtigungen',
            error ?? new Error('Keine Benachrichtigung wurde gelöscht.'),
          );
        }
      } catch (error: unknown) {
        return this.webhookFehler('Löschen der Benachrichtigungen', error);
      }
    }
    const updated = ids ? this.notifications().filter((n) => !ids.includes(n.id)) : [];
    this.notifications.set(updated);
    return { data: updated, error: null, reportedBySyncStatus: false };
  }

  /**
   * Triggers notifications when a new sale occurs.
   */
  async sendSaleNotification(sale: Sale, itemTitle: string): Promise<void> {
    if (
      this.supabase &&
      (this.workspaceService?.currentWorkspace()?.id !== sale.workspace_id ||
        this.loadedWorkspaceId() !== sale.workspace_id)
    )
      return;
    const cfg = this.config();
    if (!cfg.notifyOnSale) return;

    const profit = euro(sale.net_profit || 0);
    const price = euro(sale.sale_price);
    const roi = sale.roi || 0;
    const platform = sale.platform || 'Kleinanzeigen';

    // 1. Add In-App notification
    this.addNotification({
      type: 'sale',
      title: `Neuer Verkauf: ${itemTitle}`,
      message: `Verkauft für ${price} € auf ${platform}. Reingewinn: +${profit} € (ROI: ${roi}%).`,
      link: '/sales',
    });

    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (this.supabase && workspaceId) {
      const { error } = await this.supabase.client.functions.invoke('webhook-dispatch', {
        body: { action: 'sale', workspaceId, saleId: sale.id },
      });
      if (error) this.logger.warn('Webhook-Versand fehlgeschlagen.');
    }
  }

  /**
   * Triggers notifications when a new purchase occurs.
   */
  async sendPurchaseNotification(purchase: Purchase): Promise<void> {
    const cfg = this.config();
    if (!cfg.notifyOnPurchase) return;

    const totalCost =
      purchase.purchase_price === null
        ? undefined
        : (purchase.total_purchase_cost ?? purchase.purchase_price);
    const cost = totalCost === undefined ? 'noch nicht erfasst' : `${euro(totalCost)} €`;
    const recordNumber = purchase.record_number?.trim().replace(/^#/, '');

    this.addNotification({
      type: 'purchase',
      title: recordNumber ? `Neuer Einkauf #${recordNumber}` : 'Neuer Einkauf',
      message: `Einkaufskosten: ${cost} (${EINKAUFSART_BEZEICHNUNG[purchase.type]}).`,
      // Auf den Einkauf selbst, nicht auf die Liste: Zu einer Meldung ueber
      // einen bestimmten Einkauf gehoert dieser Einkauf. Vorher landete man auf
      // der Uebersicht und musste ihn dort suchen - und wer schon dort stand,
      // sah beim Klicken gar keine Veraenderung.
      link: `/purchases/${purchase.id}`,
    });
  }

  /**
   * Sends a test webhook notification to verify credentials.
   */
  async sendTestNotification(
    channel: 'discord' | 'telegram' | 'custom',
  ): Promise<{ success: boolean; message: string }> {
    const workspaceId = this.workspaceService?.currentWorkspace()?.id;
    if (!this.supabase || !workspaceId || this.loadedWorkspaceId() !== workspaceId)
      return {
        success: false,
        message: 'Die Kontoeinstellungen sind noch nicht geladen.',
      };
    const { data, error } = await this.supabase.client.functions.invoke<{ success: boolean }>(
      'webhook-dispatch',
      {
        body: { action: 'test', workspaceId, channel },
      },
    );
    if (!this.isCurrentWorkspace(workspaceId))
      return { success: false, message: 'Das Konto wurde gewechselt.' };
    return error || data?.success !== true
      ? {
          success: false,
          message:
            'Webhook-Versand fehlgeschlagen. Prüfe Zugangsdaten und warte vor einem erneuten Test.',
        }
      : { success: true, message: 'Testnachricht wurde versendet.' };
  }

  private istPersistenterModus(): boolean {
    return Boolean(this.supabase);
  }

  private webhookFehler<T>(vorgang: string, ursache: unknown): WebhookMutationResult<T> {
    const error =
      this.syncStatus?.melde(vorgang, ursache) ??
      (ursache instanceof Error ? ursache : new Error(String(ursache)));
    return {
      data: null,
      error,
      reportedBySyncStatus: this.syncStatus?.istZentralGemeldet(error) ?? false,
    };
  }
}
