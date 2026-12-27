import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { AccountScope } from '../../../shared/models/marketplace.models';
import type {
  LocalMessageAttachment,
  LocalQueuedMessage,
} from '../../../shared/models/marketplace-read.models';
import { AppErrorReportService } from '../../../../../core/services/app-error-report.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { VintedLocalExtensionStore } from '../../accounts/services/vinted-local-extension.store';
import { VintedLocalExtensionBridge } from '../../accounts/services/vinted-local-extension-bridge';
import { VintedMessagingApiService } from './vinted-messaging-api.service';
import type { MarketplaceMessagePermission } from '../models/vinted-messaging-response';
@Injectable()
export class VintedMessagingStore {
  private readonly api = inject(VintedMessagingApiService);
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly local = inject(VintedLocalExtensionStore);
  private readonly bridge = inject(VintedLocalExtensionBridge);
  private readonly auth = inject(AuthService);
  private readonly errorReports = inject(AppErrorReportService);
  private readonly workspace = inject(WorkspaceService);
  private readonly toast = inject(ToastService);
  private readonly storedMessages = signal<readonly LocalQueuedMessage[]>([]);
  private readonly dismissedImageIds = signal<readonly string[]>([]);
  private readonly sending = signal(false);
  private readonly failure = signal<string | null>(null);
  private readonly readFailure = signal<string | null>(null);
  private readonly loadedContext = signal<string | null>(null);
  private readonly cloudPermission = signal<MarketplaceMessagePermission | null>(null);
  private readonly context = computed(() => {
    const account = this.accounts.selectedConnection();
    const workspace = this.workspace.currentWorkspace();
    const user = this.auth.currentUser();
    const conversation = this.accounts.selectedConversationId();
    return user &&
      workspace &&
      !workspace.archived_at &&
      this.accounts.canManage() &&
      account &&
      (account.executionMode === 'local' || account.executionMode === 'cloud') &&
      account.workspaceId === workspace.id &&
      conversation
      ? JSON.stringify([
          user.id,
          workspace.id,
          account.connectionId,
          account.executionMode,
          account.externalAccountId,
          conversation,
        ])
      : null;
  });
  private readonly current = computed(
    () => this.context() !== null && this.context() === this.loadedContext(),
  );
  readonly messages = computed(() =>
    this.current()
      ? this.storedMessages().filter(
          (message) =>
            !(
              message.state === 'outcome_unknown' && this.dismissedImageIds().includes(message.id)
            ) &&
            !(
              message.state === 'cancelled' &&
              ['retried', 'original_sent'].includes(message.errorCode ?? '')
            ),
        )
      : [],
  );
  readonly busy = computed(() => this.current() && this.sending());
  readonly error = computed(() => (this.current() ? (this.failure() ?? this.readFailure()) : null));
  readonly canSend = computed(() => this.context() !== null && this.canDispatch());
  readonly localSendUpdateRequired = computed(
    () =>
      this.accounts.selectedConnection()?.executionMode === 'local' &&
      this.local.hasValidBinding() &&
      this.local.canUseBrowserProfile() &&
      this.local.binding()?.messagesSend !== true &&
      !this.local.connectionSendSupported(),
  );

  readonly cloudSendAllowed = computed(
    () =>
      this.current() &&
      this.accounts.selectedConnection()?.executionMode === 'cloud' &&
      this.cloudPermission()?.allowed === true,
  );
  private canDispatch(): boolean {
    const account = this.accounts.selectedConnection();
    if (account?.status !== 'connected' || account.accountBanned) return false;
    return account.executionMode === 'cloud'
      ? typeof account.externalAccountId === 'string' &&
          /^[1-9][0-9]{0,31}$/.test(account.externalAccountId)
      : account.executionMode === 'local' &&
          !this.localSendUpdateRequired() &&
          !this.local.busy() &&
          this.local.messagesAllowed() &&
          this.local.hasValidBinding() &&
          this.local.canUseBrowserProfile();
  }
  private revision = 0;
  private destroyed = false;
  private activeRead: { context: string | null; revision: number } | null = null;
  private readRevision = 0;
  private lastReadAt = 0;
  private readonly intents = new Map<string, string>();
  constructor() {
    effect(() => {
      const context = this.context();
      untracked(() => {
        this.revision++;
        this.readRevision++;
        this.loadedContext.set(context);
        this.storedMessages.set([]);
        this.dismissedImageIds.set(this.readDismissedImages(context));
        this.sending.set(false);
        this.failure.set(null);
        this.readFailure.set(null);
        this.cloudPermission.set(null);
        this.lastReadAt = 0;
        const account = this.accounts.selectedConnection();
        const conversationId = this.accounts.selectedConversationId();
        if (context && account && conversationId) void this.load(account, conversationId);
      });
    });
    const timer = setInterval(() => {
      const account = this.accounts.selectedConnection();
      const conversationId = this.accounts.selectedConversationId();
      const pending = this.messages().some((message) =>
        ['queued', 'claimed', 'sending'].includes(message.state),
      );
      if (
        document.visibilityState !== 'hidden' &&
        account &&
        conversationId &&
        Date.now() - this.lastReadAt >= (pending ? 10000 : 60000)
      )
        void this.load(account, conversationId);
    }, 10000);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.revision++;
      clearInterval(timer);
      this.intents.clear();
    });
  }
  dismissUnconfirmedImage(messageId: string): void {
    const context = this.context();
    if (
      !context ||
      !this.current() ||
      !this.messages().some(
        (message) =>
          message.id === messageId && message.attachment && message.state === 'outcome_unknown',
      )
    )
      return;
    const ids = [...this.readDismissedImages(context), ...this.dismissedImageIds(), messageId];
    const dismissed = [...new Set(ids)].slice(-100);
    this.dismissedImageIds.set(dismissed);
    try {
      localStorage.setItem(
        `flipbase:vinted:dismissed-image-sends:${context}`,
        JSON.stringify(dismissed),
      );
    } catch {
      // Die Anzeige funktioniert auch bei blockiertem Browserspeicher für diese Sitzung.
    }
  }

  private readDismissedImages(context: string | null): string[] {
    if (!context) return [];
    try {
      const ids: unknown = JSON.parse(
        localStorage.getItem(`flipbase:vinted:dismissed-image-sends:${context}`) ?? '[]',
      );
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  private matches(scope: AccountScope, conversationId: string): boolean {
    const account = this.accounts.selectedConnection();
    return (
      !this.destroyed &&
      this.context() !== null &&
      account?.workspaceId === scope.workspaceId &&
      account.connectionId === scope.connectionId &&
      this.accounts.selectedConversationId() === conversationId
    );
  }
  async load(scope: AccountScope, conversationId: string): Promise<void> {
    if (
      !this.matches(scope, conversationId) ||
      (this.activeRead?.context === this.context() && this.activeRead.revision === this.revision) ||
      this.sending()
    )
      return;
    const context = this.context();
    this.loadedContext.set(context);
    const revision = this.revision;
    const readRevision = ++this.readRevision;
    const activeRead = { context, revision };
    this.activeRead = activeRead;
    let failedSource: 'messages' | 'permission' = 'messages';
    try {
      const [messages, permission] = await Promise.all([
        this.api.read(scope, conversationId).catch((error) => {
          failedSource = 'messages';
          throw error;
        }),
        this.accounts.selectedConnection()?.executionMode === 'cloud'
          ? this.api.readPermission(scope).catch((error) => {
              failedSource = 'permission';
              throw error;
            })
          : Promise.resolve(null),
      ]);
      if (
        this.matches(scope, conversationId) &&
        this.context() === context &&
        revision === this.revision &&
        readRevision === this.readRevision
      ) {
        this.storedMessages.set(messages);
        this.cloudPermission.set(permission?.executionMode === 'cloud' ? permission : null);
        this.lastReadAt = Date.now();
        this.readFailure.set(null);
      }
    } catch (error) {
      if (
        this.matches(scope, conversationId) &&
        revision === this.revision &&
        readRevision === this.readRevision
      ) {
        this.readFailure.set('Die Versandwarteschlange konnte nicht geladen werden.');
        this.errorReports.reportReadDiagnostic(
          'vinted_message_queue_read_failed',
          'Die Versandwarteschlange konnte nicht geladen werden.',
          error,
          `source=${failedSource}`,
        );
      }
    } finally {
      if (this.activeRead === activeRead) this.activeRead = null;
    }
  }
  async send(
    scope: AccountScope,
    conversationId: string,
    text: string,
    attachment: LocalMessageAttachment | null,
  ): Promise<boolean> {
    if (
      !this.matches(scope, conversationId) ||
      this.sending() ||
      !this.canDispatch() ||
      text.length > 5000 ||
      (!text.trim() && !attachment)
    )
      return false;
    const context = this.context();
    this.loadedContext.set(context);
    const revision = this.revision;
    const valid = () =>
      this.matches(scope, conversationId) &&
      context === this.context() &&
      revision === this.revision;
    this.readRevision++;
    this.sending.set(true);
    this.failure.set(null);
    try {
      if (!(await this.verifyConnectedTransport(scope, valid))) return false;
      if (!valid() || !this.canDispatch()) return false;
      const queued = await this.enqueueOnce(scope, conversationId, text, attachment);
      // Eingereiht ist eingereiht, auch wenn inzwischen ein anderer Chat offen ist.
      if (!valid()) return true;
      this.storedMessages.update((messages) => [
        ...messages.filter((message) => message.id !== queued.id),
        queued,
      ]);
      this.wakeLocalDispatcher(scope, conversationId, attachment !== null, valid);
      return true;
    } catch {
      if (valid())
        this.failure.set(
          'Die Einreihung konnte nicht bestätigt werden. Prüfe die Warteschlange oder versuche dieselbe Nachricht erneut.',
        );
      return false;
    } finally {
      if (valid()) this.sending.set(false);
    }
  }
  /**
   * Reiht den Rest eines bereits abgeschickten Entwurfs ein, nachdem der Chat verlassen wurde.
   * Rechte und Konto prüft der Server; die Anzeige des jetzt offenen Chats bleibt unberührt.
   */
  async sendRemaining(
    scope: AccountScope,
    conversationId: string,
    remaining: readonly { text: string; attachment: LocalMessageAttachment | null }[],
  ): Promise<void> {
    try {
      for (const { text, attachment } of remaining)
        await this.enqueueOnce(scope, conversationId, text, attachment);
      this.wakeLocalDispatcher(scope, conversationId, false, () => false);
    } catch {
      this.toast.error(
        'Nachricht nicht vollständig gesendet',
        'Öffne den Chat und sende die fehlenden Inhalte erneut.',
      );
    }
  }
  /** Nach verlorener HTTP-Bestätigung bleibt dieselbe Nutzereingabe dieselbe Anfrage. */
  private async enqueueOnce(
    scope: AccountScope,
    conversationId: string,
    text: string,
    attachment: LocalMessageAttachment | null,
  ): Promise<LocalQueuedMessage> {
    const fingerprint = JSON.stringify([
      this.auth.currentUser()?.id,
      scope.workspaceId,
      scope.connectionId,
      conversationId,
      text,
      attachment,
    ]);
    const requestId = this.intents.get(fingerprint) ?? crypto.randomUUID();
    this.intents.set(fingerprint, requestId);
    const queued = await this.api.enqueue(scope, conversationId, requestId, text, attachment);
    this.intents.delete(fingerprint);
    return queued;
  }
  async retry(
    scope: AccountScope,
    conversationId: string,
    messageId: string,
    confirmedUnknown: boolean,
  ): Promise<boolean> {
    const message = this.messages().find(
      (entry) => entry.id === messageId && entry.conversationId === conversationId,
    );
    if (
      !this.matches(scope, conversationId) ||
      this.sending() ||
      !this.canDispatch() ||
      !message ||
      (message.state !== 'failed' && message.state !== 'outcome_unknown') ||
      (message.state === 'outcome_unknown' && !confirmedUnknown)
    )
      return false;
    const context = this.context();
    const revision = this.revision;
    const valid = () =>
      this.matches(scope, conversationId) &&
      context === this.context() &&
      revision === this.revision;
    this.readRevision++;
    this.sending.set(true);
    this.failure.set(null);
    try {
      if (!(await this.verifyConnectedTransport(scope, valid))) return false;
      if (!valid() || !this.canDispatch()) return false;
      const queued = await this.api.retry(scope, conversationId, messageId, confirmedUnknown);
      if (!valid()) return false;
      this.storedMessages.update((messages) => [
        ...messages.filter((entry) => entry.id !== messageId && entry.id !== queued.id),
        queued,
      ]);
      this.wakeLocalDispatcher(scope, conversationId, message.attachment !== null, valid);
      return true;
    } catch {
      if (valid())
        this.failure.set(
          'Die Wiederholung konnte nicht bestätigt werden. Aktualisiere den Versandstatus und versuche es erneut.',
        );
      return false;
    } finally {
      if (valid()) this.sending.set(false);
    }
  }
  private wakeLocalDispatcher(
    scope: AccountScope,
    conversationId: string,
    refreshAfterSend: boolean,
    isCurrent: () => boolean,
  ): void {
    if (
      this.accounts.selectedConnection()?.executionMode !== 'local' ||
      !this.local.canUseBrowserProfile()
    )
      return;
    void this.bridge
      .request('FLIPBASE_VINTED_LOCAL_MESSAGES_SEND', scope)
      .then((result) => {
        // Auch nach Rückmeldung der Erweiterung gilt der gespeicherte Versandstatus.
        if (
          refreshAfterSend &&
          isCurrent() &&
          result &&
          typeof result === 'object' &&
          'outcome' in result
        )
          return this.load(scope, conversationId);
        return undefined;
      })
      .catch(() => undefined);
  }

  private async verifyConnectedTransport(
    scope: AccountScope,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const account = this.accounts.selectedConnection();
    if (account?.executionMode === 'cloud') {
      if (!account.externalAccountId) return false;
      const permission = await this.api.readPermission(scope);
      if (!isCurrent() || permission.executionMode !== 'cloud') return false;
      this.cloudPermission.set(permission);
      return permission.allowed;
    }
    return isCurrent() && this.local.hasValidBinding() && this.local.canUseBrowserProfile();
  }
}
