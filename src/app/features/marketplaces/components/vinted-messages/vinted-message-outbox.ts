import { computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import {
  LucideImagePlus,
  LucideSend,
  LucideTrash2,
  LucideX,
  LucideRefreshCw,
} from '@lucide/angular';
import imageCompression from 'browser-image-compression';
import type { BadgeTone } from '../../../../shared/components/badge/badge.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import type {
  LocalMessageAttachment,
  LocalQueuedMessage,
  MarketplaceEntry,
} from '../../models/marketplace-read.models';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';
import { VintedActionOverviewStore } from '../../services/vinted-action-overview.store';
import type { VintedConversation } from './vinted-conversation';

/** Zustände, in denen eine Nachricht bereits bei Vinted angekommen sein kann. */
const deliverableQueueStates = new Set<LocalQueuedMessage['state']>([
  'queued',
  'claimed',
  'sending',
  'sent',
  'outcome_unknown',
]);
/** Vinted- und Flipbase-Zeitstempel stammen von verschiedenen Servern. */
const deliveryClockTolerance = 30_000;

export class VintedMessageOutbox {
  private readonly store = inject(MarketplaceAccountStore);
  private readonly local = inject(VintedLocalExtensionStore);
  private readonly messaging = inject(VintedMessagingStore);
  private readonly actionOverview = inject(VintedActionOverviewStore);
  private readonly dialog = inject(ConfirmDialogService);

  constructor(
    private readonly chat: VintedConversation,
    private readonly openConversation: (entry: MarketplaceEntry) => Promise<void>,
    private readonly focusConversation: (key: string) => void,
  ) {}

  readonly retryIcon = LucideRefreshCw;
  readonly dismissIcon = LucideX;
  readonly retryingMessageId = signal<string | null>(null);
  readonly composer = new FormGroup({
    text: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(5000)] }),
  });
  readonly attachment = signal<LocalMessageAttachment | null>(null);
  readonly attachmentPreview = computed(() => {
    const attachment = this.attachment();
    return attachment ? `data:${attachment.mimeType};base64,${attachment.base64}` : null;
  });
  /**
   * Warteschlange und Vinted-Verlauf laden getrennt. Steht eine Nachricht schon im
   * Verlauf, während die Warteschlange noch einen älteren Stand kennt, wird sie hier
   * ausgeblendet, damit sie nicht doppelt erscheint.
   */
  readonly queuedMessages = computed(() => {
    const transcript = this.chat.transcript();
    const deliveredIds = new Set(transcript.map((entry) => entry.externalId));
    // Jede eigene Verlaufsnachricht deckt höchstens einen Warteschlangen-Eintrag ab.
    const unmatched = transcript.filter(
      (entry) =>
        entry.direction === 'outbound' &&
        !entry.imageUrls?.length &&
        entry.messageType !== 'photo_message' &&
        entry.text?.trim(),
    );
    return this.messaging
      .messages()
      .filter((message) => message.conversationId === this.store.selectedConversationId())
      .filter((message) => {
        // Mit Vinted-ID gilt nur die exakte Zuordnung.
        if (message.externalMessageId) return !deliveredIds.has(message.externalMessageId);
        if (message.attachment || !deliverableQueueStates.has(message.state)) return true;
        const text = message.text?.trim();
        const queuedAt = Date.parse(message.createdAt);
        if (!text || !Number.isFinite(queuedAt)) return true;
        const match = unmatched.findIndex(
          (entry) =>
            entry.text?.trim() === text &&
            Date.parse(entry.occurredAt ?? '') >= queuedAt - deliveryClockTolerance,
        );
        if (match < 0) return true;
        unmatched.splice(match, 1);
        return false;
      });
  });
  readonly preparingAttachment = signal(false);
  readonly composerError = signal<string | null>(null);
  readonly imageIcon = LucideImagePlus;
  readonly sendIcon = LucideSend;
  readonly removeIcon = LucideTrash2;
  private draftRevision = 0;

  queueStatus(message: LocalQueuedMessage): string {
    switch (message.state) {
      case 'sent':
        return 'Gesendet';
      case 'failed':
        return 'Senden fehlgeschlagen';
      case 'outcome_unknown':
        return 'Versandstatus unklar – bitte auf Vinted prüfen';
      case 'cancelled':
        return 'Abgebrochen';
      case 'sending':
        return 'Wird gesendet';
      default:
        return 'In der Warteschlange';
    }
  }

  isQueuePending(message: LocalQueuedMessage): boolean {
    return ['queued', 'claimed', 'sending'].includes(message.state);
  }

  queueTone(message: LocalQueuedMessage): BadgeTone {
    switch (message.state) {
      case 'sent':
        return 'success';
      case 'failed':
        return 'critical';
      case 'outcome_unknown':
        return 'caution';
      default:
        return 'neutral';
    }
  }

  canRetryMessage(message: LocalQueuedMessage): boolean {
    return (
      (message.state === 'failed' || message.state === 'outcome_unknown') &&
      this.messaging.canSend()
    );
  }

  canDismissImageSend(message: LocalQueuedMessage): boolean {
    return message.state === 'outcome_unknown' && message.attachment !== null;
  }

  async dismissImageSend(message: LocalQueuedMessage): Promise<void> {
    const key = this.chat.conversationKey();
    if (
      !key ||
      this.store.selectedConversationId() !== message.conversationId ||
      !this.canDismissImageSend(message) ||
      this.retryingMessageId()
    )
      return;
    const confirmed = await this.dialog.frage({
      titel: 'Versandeintrag ausblenden?',
      text: 'Wenn Du das Bild im Vinted-Verlauf siehst, kannst Du den unklaren Versandeintrag in diesem Browser ausblenden.',
      bestaetigenText: 'Ausblenden',
    });
    if (confirmed && this.chat.conversationKey() === key) {
      this.messaging.dismissUnconfirmedImage(message.id);
      this.focusConversation(key);
    }
  }

  async retryMessage(message: LocalQueuedMessage): Promise<void> {
    const account = this.store.selectedConnection();
    const conversation = this.chat.conversation();
    const key = this.chat.conversationKey();
    if (
      !account ||
      !conversation ||
      !key ||
      message.conversationId !== conversation.id ||
      !this.canRetryMessage(message) ||
      this.retryingMessageId() ||
      this.messaging.busy()
    )
      return;
    this.retryingMessageId.set(message.id);
    try {
      if (message.state === 'outcome_unknown') {
        await this.openConversation(conversation);
        if (
          key !== this.chat.conversationKey() ||
          this.chat.conversationReadError() ||
          this.store.error()
        )
          return;
        if (
          message.attachment &&
          !this.queuedMessages().some(
            (entry) => entry.id === message.id && entry.state === 'outcome_unknown',
          )
        )
          return;
        const alreadyPresent =
          !message.attachment &&
          this.chat
            .transcript()
            .some(
              (entry) =>
                entry.direction === 'outbound' &&
                entry.text === message.text &&
                Date.parse(entry.occurredAt ?? '') >= Date.parse(message.createdAt),
            );
        if (alreadyPresent) {
          await this.dialog.zeigeHinweis(
            'Nachricht bereits vorhanden',
            'Diese Nachricht ist bereits im Vinted-Verlauf vorhanden. Sie wird nicht erneut gesendet.',
          );
          return;
        }
        const confirmed = await this.dialog.frage({
          titel: 'Nachricht erneut senden?',
          text: 'Der bisherige Versandstatus ist unklar. Prüfe den Vinted-Verlauf: Wenn die Nachricht dort bereits steht, brich ab. Bestätige nur, wenn sie nicht gesendet wurde. Bei einem Bildanhang prüfe auch das Bild.',
          bestaetigenText: 'Nicht gesendet – erneut senden',
        });
        if (!confirmed || key !== this.chat.conversationKey()) return;
      }
      await this.messaging.retry(
        { workspaceId: account.workspaceId, connectionId: account.connectionId },
        conversation.id,
        message.id,
        message.state === 'outcome_unknown',
      );
    } finally {
      if (this.retryingMessageId() === message.id) this.retryingMessageId.set(null);
    }
  }

  async selectAttachment(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const revision = ++this.draftRevision;
    this.composerError.set(null);
    this.preparingAttachment.set(false);
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      this.composerError.set('Wähle ein PNG- oder JPEG-Bild.');
      return;
    }
    this.preparingAttachment.set(true);
    try {
      const compressed = await imageCompression(file, {
        maxSizeMB: 0.25,
        maxWidthOrHeight: 1600,
        useWebWorker: true,
        fileType: file.type,
      });
      if (compressed.size > 256 * 1024)
        throw new Error(
          'Das Bild ist nach der Verkleinerung noch zu groß. Wähle ein kleineres Bild.',
        );
      const preview = await imageCompression.getDataUrlFromFile(compressed);
      if (revision !== this.draftRevision) return;
      const base64 = preview.slice(preview.indexOf(',') + 1);
      const extension = file.type === 'image/png' ? '.png' : '.jpg';
      const filename =
        file.name
          .replace(/\.[^.]*$/u, '')
          .replace(/[\p{Cc}/\\]/gu, '')
          .trim() || 'Nachrichtenbild';
      const name = `${[...filename].slice(0, 120 - extension.length).join('')}${extension}`;
      this.attachment.set({ name, mimeType: file.type, base64 });
    } catch (error) {
      if (revision === this.draftRevision)
        this.composerError.set(
          error instanceof Error ? error.message : 'Das Bild konnte nicht vorbereitet werden.',
        );
    } finally {
      if (revision === this.draftRevision) this.preparingAttachment.set(false);
    }
  }

  clearAttachment(): void {
    this.draftRevision++;
    this.attachment.set(null);
    this.preparingAttachment.set(false);
    this.composerError.set(null);
  }

  async sendMessage(): Promise<void> {
    const account = this.store.selectedConnection();
    const conversationId = this.store.selectedConversationId();
    const key = this.chat.conversationKey();
    const text = this.composer.controls.text.value.trim();
    const attachment = this.attachment();
    if (
      !account ||
      !this.messaging.canSend() ||
      account.status !== 'connected' ||
      account.accountBanned ||
      !conversationId ||
      !key ||
      !this.store.canManage() ||
      this.composer.invalid ||
      (!text && !attachment) ||
      this.messaging.busy() ||
      this.preparingAttachment()
    )
      return;
    const accepted = await this.messaging.send(
      { workspaceId: account.workspaceId, connectionId: account.connectionId },
      conversationId,
      text,
      attachment,
    );
    if (
      accepted &&
      key === this.chat.conversationKey() &&
      text === this.composer.controls.text.value.trim() &&
      attachment === this.attachment()
    ) {
      this.composer.reset();
      this.clearAttachment();
      void this.actionOverview.refresh();
    }
  }

  trackDelivery(): void {
    // Die Warteschlange kennt den bestätigten Versand vor dem nächsten Postfachimport.
    const requestedImageReads = new Set<string>();
    effect(() => {
      const conversation = this.chat.conversation();
      if (
        !conversation ||
        this.chat.isRefreshingConversation() ||
        this.retryingMessageId() ||
        (this.store.selectedConnection()?.executionMode === 'local' && this.local.busy())
      )
        return;
      const importedImages = new Set(
        this.chat
          .transcript()
          .filter((entry) => entry.imageUrls?.length)
          .map((entry) => entry.externalId),
      );
      const waiting = this.messaging
        .messages()
        .filter(
          (message) =>
            message.conversationId === conversation.id &&
            message.attachment &&
            message.state === 'sent' &&
            message.externalMessageId &&
            !importedImages.has(message.externalMessageId) &&
            !requestedImageReads.has(message.id),
        );
      if (!waiting.length) return;
      for (const message of waiting) requestedImageReads.add(message.id);
      untracked(() => void this.openConversation(conversation));
    });
    // Neue eigene Nachricht im Verlauf: Warteschlange sofort statt erst beim nächsten Intervall abgleichen.
    let outboundCount: number | null = null;
    effect(() => {
      const count = this.chat.transcript().filter((entry) => entry.direction === 'outbound').length;
      untracked(() => {
        const grew = outboundCount !== null && count > outboundCount;
        outboundCount = count;
        const account = this.store.selectedConnection();
        const conversationId = this.store.selectedConversationId();
        if (
          grew &&
          account &&
          conversationId &&
          this.messaging
            .messages()
            .some((message) => ['queued', 'claimed', 'sending'].includes(message.state))
        )
          void this.messaging.load(
            { workspaceId: account.workspaceId, connectionId: account.connectionId },
            conversationId,
          );
      });
    });
    effect(() => {
      this.chat.context();
      const key = this.chat.conversationKey();
      untracked(() => {
        const account = this.store.selectedConnection();
        const conversationId = this.store.selectedConversationId();
        this.draftRevision++;
        this.composer.reset();
        this.attachment.set(null);
        this.composerError.set(null);
        this.preparingAttachment.set(false);
        if (key && account && conversationId)
          void this.messaging.load(
            { workspaceId: account.workspaceId, connectionId: account.connectionId },
            conversationId,
          );
      });
    });
  }
}
