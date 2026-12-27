import { DestroyRef, computed, inject, signal } from '@angular/core';
import type { BadgeTone } from '../../../../../../shared/components/badge/badge.component';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedLocalExtensionStore } from '../../../accounts/services/vinted-local-extension.store';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';
import { VintedActionOverviewStore } from '../../../actions/services/vinted-action-overview.store';
import { VintedNegotiationActionStore } from '../../services/vinted-negotiation-action.store';
import {
  negotiationStateLabels,
  type NegotiationAction,
  type NegotiationState,
} from '../../models/vinted-negotiation';
import { formatConversationTime, formatMessageDay } from './vinted-message-time';
import type { VintedConversation } from './vinted-conversation';

const offerActionTitles: Record<NegotiationAction, string> = {
  accept: 'Angebot annehmen',
  decline: 'Angebot ablehnen',
  counter: 'Gegenangebot senden',
};
const offerActionPendingLabels: Record<NegotiationAction, string> = {
  accept: 'Preis wird angenommen',
  decline: 'Preis wird abgelehnt',
  counter: 'Gegenangebot wird gesendet',
};
const offerActionDoneLabels: Record<NegotiationAction, string> = {
  accept: 'Angebot angenommen',
  decline: 'Angebot abgelehnt',
  counter: 'Gegenangebot gesendet',
};

export class VintedMessagePresentation {
  private readonly store = inject(MarketplaceAccountStore);
  private readonly local = inject(VintedLocalExtensionStore);
  private readonly messaging = inject(VintedMessagingStore);
  private readonly actionOverview = inject(VintedActionOverviewStore);
  private readonly negotiationActions = inject(VintedNegotiationActionStore);

  constructor(private readonly chat: VintedConversation) {}

  readonly now = signal(Date.now());
  readonly datedTranscript = computed(() =>
    // Kaufbelege bleiben für die Verhandlungssperre erhalten, sind aber kein Chattext.
    this.chat
      .transcript()
      .filter((entry) => entry.messageType !== 'purchase')
      .map((entry, index, entries) => ({
        entry,
        startsDay:
          index === 0 ||
          this.messageDay(entry.occurredAt) !== this.messageDay(entries[index - 1].occurredAt),
      })),
  );
  readonly lastActiveLabel = computed(() => {
    const timestamp = this.chat.conversation()?.lastActiveAt;
    if (!timestamp) return 'Letzte Aktivität unbekannt';
    const seconds = Math.max(0, (this.now() - Date.parse(timestamp)) / 1000);
    if (!Number.isFinite(seconds)) return 'Letzte Aktivität unbekannt';
    if (seconds < 60) return 'Zuletzt aktiv gerade eben';
    const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] =
      seconds < 3600
        ? [Math.floor(seconds / 60), 'minute']
        : seconds < 86400
          ? [Math.floor(seconds / 3600), 'hour']
          : [Math.floor(seconds / 86400), 'day'];
    return `Zuletzt aktiv ${new Intl.RelativeTimeFormat('de', { numeric: 'always' }).format(-amount, unit)}`;
  });

  messageKind(entry: MarketplaceEntry): 'system' | 'offer' | 'text' {
    return entry.messageType === 'status_message' ||
      entry.messageType === 'action_message' ||
      entry.messageType === 'payment_message'
      ? 'system'
      : entry.messageType === 'offer_request_message' || entry.messageType === 'offer_message'
        ? 'offer'
        : 'text';
  }

  systemMessageIcon(entry: MarketplaceEntry): string | null {
    const text = (entry.text ?? entry.title ?? '').trim();
    if (!text) return null;
    if (/^\p{Extended_Pictographic}/u.test(text)) {
      return null;
    }
    const lower = text.toLowerCase();
    if (
      lower.includes('verschickt') ||
      lower.includes('versendet') ||
      lower.includes('sendung') ||
      lower.includes('paket') ||
      lower.includes('versand')
    ) {
      return '📦';
    }
    if (
      lower.includes('verkauft') ||
      lower.includes('kauf') ||
      lower.includes('bestellung') ||
      lower.includes('abgeschlossen') ||
      lower.includes('transaktion')
    ) {
      return '🤝';
    }
    if (lower.includes('geliefert') || lower.includes('zugestellt') || lower.includes('erhalt')) {
      return '📬';
    }
    if (lower.includes('storniert') || lower.includes('abgebrochen')) {
      return '❌';
    }
    if (lower.includes('bezahlt') || lower.includes('zahlung')) {
      return '💳';
    }
    if (lower.includes('bewertung') || lower.includes('bewertet')) {
      return '⭐';
    }
    return 'ℹ️';
  }

  conversationTime(timestamp: string | null): string {
    return formatConversationTime(timestamp, this.now());
  }

  messageDayLabel(timestamp: string | null): string {
    return formatMessageDay(timestamp, this.now());
  }

  messageBody(entry: MarketplaceEntry): string | null {
    if (entry.imageUrls?.length && this.messageKind(entry) === 'text')
      return entry.text?.trim() ? entry.text : null;
    if (entry.messageType === 'photo_message') return entry.text ?? 'Bild';
    if (this.messageKind(entry) !== 'offer') return entry.text ?? entry.title;
    return this.offerText(entry.text) ?? this.offerText(entry.title);
  }

  offerTitle(entry: MarketplaceEntry): string | null {
    const title = this.offerText(entry.title);
    return title && this.offerText(entry.text) && title !== entry.text ? title : null;
  }

  private offerText(text: string | null | undefined): string | null {
    const trimmed = text?.trim();
    return !trimmed || /^(?:offer[ _-](?:request[ _-])?message|Nachricht|Angebot)$/i.test(trimmed)
      ? null
      : trimmed;
  }

  private messageDay(timestamp: string | null): string {
    return timestamp ? new Date(timestamp).toLocaleDateString('de-DE') : '';
  }

  offerLabel(entry: MarketplaceEntry): string {
    return entry.direction === 'outbound' ? 'Angebot gesendet' : 'Angebot erhalten';
  }

  canActOnOffer(entry: MarketplaceEntry): boolean {
    const offer = entry.negotiationOffer;
    if (
      !offer ||
      entry.direction !== 'inbound' ||
      entry.messageType !== 'offer_request_message' ||
      (entry.offerStatus != null && !['pending', '10'].includes(entry.offerStatus)) ||
      !entry.occurredAt ||
      !Number.isFinite(Date.parse(entry.occurredAt))
    )
      return false;
    const account = this.store.selectedConnection();
    const conversation = this.chat.conversation();
    if (
      !account ||
      !conversation ||
      !this.chat.context() ||
      !this.store.canManage() ||
      this.store.loadingMessages() ||
      this.chat.isRefreshingConversation() ||
      this.chat.conversationReadError() ||
      account.status !== 'connected' ||
      account.accountBanned ||
      entry.workspaceId !== account.workspaceId ||
      entry.connectionId !== account.connectionId ||
      entry.conversationId !== conversation.id ||
      offer.sellerId !== account.externalAccountId ||
      offer.buyerId !== conversation.partnerId ||
      offer.itemId !== conversation.itemId ||
      ['sold', 'completed', 'transaction_completed', 'cancelled'].includes(
        conversation.transactionStatus ?? '',
      ) ||
      this.chat.transcript().some((message) => message.negotiationEvent?.confirmed)
    )
      return false;
    const offers = this.chat
      .transcript()
      .filter((message) => this.messageKind(message) === 'offer');
    if (
      offers.some(
        (message) => !message.occurredAt || !Number.isFinite(Date.parse(message.occurredAt)),
      )
    )
      return false;
    if (
      offers.at(-1)?.id !== entry.id ||
      offers.some(
        (message) =>
          message.id !== entry.id &&
          Date.parse(message.occurredAt ?? '') >= Date.parse(entry.occurredAt ?? ''),
      )
    )
      return false;
    return (
      this.messaging.canSend() &&
      (account.executionMode === 'cloud'
        ? this.messaging.cloudSendAllowed()
        : this.local.hasValidBinding() && this.local.binding()?.messagesSend === true)
    );
  }

  isAccountBanned(connectionId: string): boolean {
    const account = this.store
      .connections()
      .find((candidate) => candidate.connectionId === connectionId);
    return account?.accountBanned === true && account.status !== 'disconnected';
  }

  /** Eigene Chatkachel für eine beauftragte Angebotsaktion, bis Vinted den neuen Stand zeigt. */
  offerActionTile(entry: MarketplaceEntry): {
    action: NegotiationAction;
    state: NegotiationState;
    title: string;
    detail: string | null;
    statusLabel: string;
    statusTone: BadgeTone;
    pending: boolean;
  } | null {
    if (this.messageKind(entry) !== 'offer') return null;
    const receipt = this.negotiationActions.receipts().get(this.negotiationActions.key(entry));
    if (!receipt) return null;
    const offerStillOpen = ['pending', '10'].includes(entry.offerStatus ?? 'pending');
    // Zeigt Vinted den neuen Angebotsstand, übernimmt das Angebot selbst die Anzeige.
    if (receipt.state === 'sent' && !offerStillOpen) return null;
    const pending = ['queued', 'claimed', 'sending'].includes(receipt.state);
    const offered = entry.negotiationOffer?.offeredPriceCents;
    const price =
      receipt.action !== 'counter' && typeof offered === 'number'
        ? new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
            offered / 100,
          )
        : null;
    const detail = [price, this.offerTitle(entry)].filter(Boolean).join(' · ') || null;
    return {
      action: receipt.action,
      state: receipt.state,
      title: offerActionTitles[receipt.action],
      detail,
      statusLabel: pending
        ? offerActionPendingLabels[receipt.action]
        : receipt.state === 'sent'
          ? offerActionDoneLabels[receipt.action]
          : negotiationStateLabels[receipt.state],
      statusTone:
        receipt.state === 'sent'
          ? 'success'
          : receipt.state === 'failed'
            ? 'critical'
            : receipt.state === 'outcome_unknown'
              ? 'caution'
              : 'neutral',
      pending,
    };
  }

  hasOfferReceipt(entry: MarketplaceEntry): boolean {
    return this.actionOverview
      .actions()
      .some(
        (action) =>
          action.source === 'negotiation' &&
          !action.isAutomated &&
          action.messageId === entry.id &&
          action.conversationId === entry.conversationId &&
          action.offerId === entry.negotiationOffer?.offerId &&
          action.kind !== 'message',
      );
  }

  offerPrices(entry: MarketplaceEntry): { offered: string | null; original: string | null } {
    const [offered, original] = (entry.priceLabel ?? '').split(' statt ');
    return { offered: offered || null, original: original || null };
  }

  /** Angenommen grün, abgelehnt rot; offene und unbekannte Stände bleiben zurückhaltend. */
  offerStatusTone(entry: MarketplaceEntry): BadgeTone {
    switch (entry.offerStatus?.toLocaleLowerCase('de')) {
      case 'accepted':
      case '20':
        return 'success';
      case 'declined':
      case 'rejected':
      case '30':
        return 'critical';
      default:
        return 'neutral';
    }
  }

  offerStatusLabel(entry: MarketplaceEntry): string | null {
    switch (entry.offerStatus?.toLocaleLowerCase('de')) {
      case 'accepted':
      case '20':
        return 'Angenommen';
      case 'declined':
      case 'rejected':
      case '30':
        return 'Abgelehnt';
      case 'pending':
      case '10':
        return 'Offen';
      case 'cancelled':
      case '40':
        return 'Abgebrochen';
      default:
        return entry.offerStatus ?? null;
    }
  }

  startClock(): void {
    const clock = setInterval(() => this.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }
}
