import { VintedShippingLabelStore } from '../../services/vinted-shipping-label.store';
import { VintedShippingLabelActionsComponent } from '../vinted-shipping-label-actions/vinted-shipping-label-actions.component';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  DestroyRef,
  afterEveryRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideArrowLeft,
  LucideImagePlus,
  LucideSend,
  LucideTrash2,
  LucideX,
  LucideTag,
  LucideBot,
  LucideRefreshCw,
  LucideUser,
  LucideChevronRight,
} from '@lucide/angular';
import imageCompression from 'browser-image-compression';
import { LoggerService } from '../../../../core/services/logger.service';
import {
  BadgeComponent,
  type BadgeTone,
} from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type {
  LocalMessageAttachment,
  LocalQueuedMessage,
  MarketplaceEntry,
} from '../../models/marketplace-read.models';
import type { AccountScope } from '../../models/marketplace.models';
import { vintedAccountEntryKey } from '../../models/vinted-account-list';
import { createVintedAccountList } from '../../services/vinted-addressed-list';
import { VintedInboxUnreadCountStore } from '../../services/vinted-inbox-unread-count.store';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import {
  MarketplaceApiService,
  type VintedConversationItemTarget,
} from '../../services/marketplace-api.service';
import { vintedPublicationIsOnline } from '../../models/vinted-publication-state';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSearchInputComponent } from '../../../../shared/components/custom-search-input/custom-search-input.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { formatConversationTime, formatMessageDay } from './vinted-message-time';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';
import { VintedOfferActionsComponent } from '../vinted-offer-actions/vinted-offer-actions.component';
import { VintedActionOverviewStore } from '../../services/vinted-action-overview.store';
import { VintedChatPendingBubbleComponent } from '../vinted-chat-pending-bubble/vinted-chat-pending-bubble.component';
import { VintedFavoriteDraftChatComponent } from '../vinted-favorite-draft-chat/vinted-favorite-draft-chat.component';
import { VintedConversationOfferComponent } from '../vinted-conversation-offer/vinted-conversation-offer.component';
import type { FavoriteChatDraftScope } from '../../models/vinted-favorite-chat-draft';
import { VintedNegotiationActionStore } from '../../services/vinted-negotiation-action.store';
import {
  negotiationStateLabels,
  type NegotiationAction,
  type NegotiationState,
} from '../../models/vinted-negotiation';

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

function preserveConversationMetadata(
  entry: MarketplaceEntry,
  previous?: MarketplaceEntry | null,
): MarketplaceEntry {
  return {
    ...entry,
    itemId: entry.itemId ?? previous?.itemId ?? null,
    itemTitle: entry.itemTitle ?? previous?.itemTitle ?? null,
    itemImageUrl: entry.itemImageUrl ?? previous?.itemImageUrl ?? null,
    itemPrice: entry.itemPrice ?? previous?.itemPrice ?? null,
    itemCurrency: entry.itemCurrency ?? previous?.itemCurrency ?? null,
    partnerId: entry.partnerId ?? previous?.partnerId ?? null,
    lastActiveAt: entry.lastActiveAt ?? previous?.lastActiveAt ?? null,
    transactionStatus: entry.transactionStatus ?? previous?.transactionStatus ?? null,
  };
}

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
const favoriteIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;

type ConversationFilter = 'all' | 'unread' | 'questions' | 'negotiating' | 'sold' | 'system';

const conversationFilters: readonly SelectOption<ConversationFilter>[] = [
  { value: 'all', label: 'Alle' },
  { value: 'unread', label: 'Ungelesen' },
  { value: 'questions', label: 'Fragen' },
  { value: 'negotiating', label: 'Verhandlung' },
  { value: 'sold', label: 'Verkauft' },
  { value: 'system', label: 'Systemnachrichten' },
];

interface ReadingPosition {
  key: string;
  height: number;
  top: number;
  atBottom: boolean;
  items: string;
}

interface ConversationItemLookup {
  readonly key: string;
  readonly scope: AccountScope;
  readonly conversationId: string;
  readonly itemId: string | null;
}

@Component({
  selector: 'app-vinted-messages',
  imports: [
    CurrencyPipe,
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    ReactiveFormsModule,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    ProductThumbnailComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    TextFieldComponent,
    LoadingIndicatorComponent,
    LucideTag,
    LucideBot,
    LucideChevronRight,
    VintedOfferActionsComponent,
    VintedChatPendingBubbleComponent,
    VintedFavoriteDraftChatComponent,
    VintedConversationOfferComponent,
    VintedShippingLabelActionsComponent,
    NoticeBannerComponent,
  ],
  providers: [VintedActionOverviewStore],
  templateUrl: './vinted-messages.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedMessagesComponent {
  readonly retryIcon = LucideRefreshCw;
  readonly dismissIcon = LucideX;
  readonly userIcon = LucideUser;
  readonly retryingMessageId = signal<string | null>(null);
  readonly store = inject(MarketplaceAccountStore);
  readonly local = inject(VintedLocalExtensionStore);
  readonly messaging = inject(VintedMessagingStore);
  readonly actionOverview = inject(VintedActionOverviewStore);
  private readonly shippingLabels = inject(VintedShippingLabelStore);
  private readonly negotiationActions = inject(VintedNegotiationActionStore);
  readonly search = signal('');
  readonly conversationFilter = signal<ConversationFilter | null>('all');
  readonly conversationSort = signal<'latest' | 'oldest' | null>('latest');
  private readonly accountSearch = signal('');
  private readonly inbox = inject(VintedInboxUnreadCountStore);
  private readonly pagedInbox = computed(() => !!this.store.snapshot()?.conversations.nextCursor);
  readonly accountList = createVintedAccountList(
    () => ({
      kind: 'conversation',
      query: this.accountSearch(),
      filter: this.conversationFilter() ?? 'all',
      oldestFirst: this.conversationSort() === 'oldest',
    }),
    () => this.pagedInbox() && this.conversationFilter() === 'unread',
  );
  readonly entryKey = vintedAccountEntryKey;
  private readonly pinnedConversation = signal<MarketplaceEntry | null>(null);
  readonly conversationPage = computed(() =>
    this.accountList.active() ? this.accountList.page() : this.store.snapshot()?.conversations,
  );
  readonly filterOptions = computed<readonly SelectOption<ConversationFilter>[]>(() =>
    conversationFilters.map((option) => ({
      ...option,
      label:
        option.value === 'all'
          ? option.label
          : `${option.label} (${this.filterCount(option.value)})`,
    })),
  );
  readonly sortOptions: readonly SelectOption<'latest' | 'oldest'>[] = [
    { value: 'latest', label: 'Neueste zuerst' },
    { value: 'oldest', label: 'Älteste zuerst' },
  ];
  readonly visibleConversations = computed(() => {
    if (this.accountList.active()) {
      const items = this.accountList.page()?.items ?? [];
      const focused = this.pinnedConversation();
      const entries =
        this.accountList.showAllAccounts() &&
        focused &&
        this.accountList.labels().has(focused.connectionId) &&
        items.every((entry) => this.entryKey(entry) !== this.entryKey(focused))
          ? [focused, ...items]
          : items;
      return entries
        .map((entry) => this.store.withConversationReadState(entry))
        .filter((entry) => this.conversationFilter() !== 'unread' || entry.unread);
    }
    const search = this.search().trim().toLocaleLowerCase('de');
    const filter = this.conversationFilter();
    return (this.store.snapshot()?.conversations.items ?? [])
      .map((entry) => this.store.withConversationReadState(entry))
      .filter(
        (entry) =>
          (!search ||
            `${entry.title} ${entry.text ?? ''} ${entry.itemTitle ?? ''}`
              .toLocaleLowerCase('de')
              .includes(search)) &&
          this.matchesFilter(entry, filter),
      )
      .sort((first, second) => {
        const firstTimestamp = Date.parse(first.occurredAt ?? '');
        const secondTimestamp = Date.parse(second.occurredAt ?? '');
        if (!Number.isFinite(firstTimestamp)) return Number.isFinite(secondTimestamp) ? 1 : 0;
        if (!Number.isFinite(secondTimestamp)) return -1;
        const difference = firstTimestamp - secondTimestamp;
        return this.conversationSort() === 'oldest' ? difference : -difference;
      });
  });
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
    const transcript = this.transcript();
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
  private openRevision = 0;
  private providerRead: Promise<void> = Promise.resolve();
  private readonly conversationRead = signal<{
    key: string;
    error: string | null;
    observedAt: string | null;
  } | null>(null);
  readonly conversationReadError = computed(() =>
    this.conversationRead()?.key === this.conversationKey() ? this.conversationRead()?.error : null,
  );
  readonly conversationCheckedAt = computed(() => {
    const read = this.conversationRead();
    const checkedAt = this.conversation()?.detailCheckedAt;
    return read?.key === this.conversationKey() &&
      read?.observedAt &&
      checkedAt &&
      Date.parse(checkedAt) >= Date.parse(read.observedAt)
      ? checkedAt
      : null;
  });
  readonly now = signal(Date.now());
  private readonly openingConversation = signal<{ context: string | null; id: string } | null>(
    null,
  );
  readonly isRefreshingConversation = computed(() => {
    const opening = this.openingConversation();
    return (
      opening !== null &&
      opening.context === this.context() &&
      opening.id === this.store.selectedConversationId()
    );
  });
  readonly isOpeningConversation = computed(
    () => this.isRefreshingConversation() && !this.conversation(),
  );
  private readonly dialog = inject(ConfirmDialogService);
  private readonly marketplaceApi = inject(MarketplaceApiService);
  private readonly logger = inject(LoggerService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** Ein Klick auf einen Favoriten öffnet den Chat-Entwurf, bis ein Gespräch gewählt wird. */
  private readonly favoriteDraftOpen = signal(true);
  readonly favoriteDraft = computed<FavoriteChatDraftScope | null>(
    () => {
      const query = this.query();
      const notificationId = query.get('favoriteId');
      const connectionId = query.get('connectionId');
      const account = this.store.selectedConnection();
      if (
        !this.favoriteDraftOpen() ||
        !notificationId ||
        !favoriteIdPattern.test(notificationId) ||
        query.get('conversationId') ||
        !this.store.canManage() ||
        !account ||
        account.connectionId !== connectionId
      )
        return null;
      return { workspaceId: account.workspaceId, connectionId, notificationId };
    },
    {
      equal: (a, b) =>
        a === b ||
        (!!a &&
          !!b &&
          a.workspaceId === b.workspaceId &&
          a.connectionId === b.connectionId &&
          a.notificationId === b.notificationId),
    },
  );
  private favoriteQuery: string | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('conversationHeading');
  private readonly listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  private readonly log = viewChild<ElementRef<HTMLElement>>('messageLog');
  private readonly savedConversation = signal<{ key: string; entry: MarketplaceEntry } | null>(
    null,
  );
  readonly backIcon = LucideArrowLeft;
  readonly notice = signal<string | null>(null);
  readonly context = computed(() => {
    const account = this.store.selectedConnection();
    return account && this.store.canManage()
      ? JSON.stringify([account.workspaceId, account.connectionId, this.store.selectionVersion()])
      : null;
  });
  readonly conversationKey = computed(() => {
    const context = this.context();
    const id = this.store.selectedConversationId();
    return context && id ? JSON.stringify([context, id]) : null;
  });
  readonly conversation = computed(() => {
    if (!this.conversationKey()) return null;
    const current = this.store.selectedConversationEntry();
    const saved = this.savedConversation();
    const previous = saved?.key === this.conversationKey() ? saved.entry : null;
    const entry = current ? preserveConversationMetadata(current, previous) : previous;
    return entry ? this.store.withConversationReadState(entry) : null;
  });
  private readonly knownConversationItem = computed<VintedConversationItemTarget | null>(() => {
    const conversation = this.conversation();
    const snapshot = this.store.snapshot();
    if (
      !conversation ||
      snapshot?.workspaceId !== conversation.workspaceId ||
      snapshot.connectionId !== conversation.connectionId
    )
      return null;
    const sale = snapshot.sales?.items.find(
      (entry) =>
        entry.conversationId === conversation.id &&
        (entry.saleState === 'sold' ||
          entry.saleState === 'shipped' ||
          entry.saleState === 'completed' ||
          entry.saleState === 'cancelled'),
    );
    if (sale) return { kind: 'sale', id: sale.id };
    const publication = conversation.itemId
      ? snapshot.publications?.items.find(
          (entry) =>
            entry.externalId === conversation.itemId &&
            vintedPublicationIsOnline(entry.publicationState),
        )
      : null;
    return publication ? { kind: 'publication', id: publication.id } : null;
  });
  private readonly conversationItemLookup = computed<ConversationItemLookup | null>(
    () => {
      const conversation = this.conversation();
      const key = this.conversationKey();
      const snapshot = this.store.snapshot();
      if (
        !key ||
        !conversation ||
        snapshot?.workspaceId !== conversation.workspaceId ||
        snapshot.connectionId !== conversation.connectionId
      )
        return null;
      const knownItem = this.knownConversationItem();
      const hasMoreSales = !!snapshot.sales?.nextCursor;
      const hasMorePublications =
        !knownItem && !!conversation.itemId && !!snapshot.publications?.nextCursor;
      if (knownItem?.kind === 'sale' || (!hasMoreSales && !hasMorePublications)) return null;
      return {
        key,
        scope: { workspaceId: conversation.workspaceId, connectionId: conversation.connectionId },
        conversationId: conversation.id,
        itemId: conversation.itemId ?? null,
      };
    },
    { equal: (previous, next) => previous?.key === next?.key && previous?.itemId === next?.itemId },
  );
  private readonly resolvedConversationItem = signal<{
    lookup: ConversationItemLookup;
    target: VintedConversationItemTarget | null;
  } | null>(null);
  readonly conversationItemLink = computed(() => {
    const conversation = this.conversation();
    const lookup = this.conversationItemLookup();
    const resolved = this.resolvedConversationItem();
    const target = lookup
      ? resolved?.lookup === lookup
        ? resolved.target
        : null
      : this.knownConversationItem();
    if (!conversation || !target) return null;
    const { workspaceId, connectionId } = conversation;
    return target.kind === 'sale'
      ? {
          route: ['/marketplaces/vinted/sales'],
          queryParams: { workspaceId, connectionId, saleId: target.id },
          label: 'Verkauf öffnen',
        }
      : {
          route: ['/marketplaces/vinted/listings', connectionId, target.id],
          queryParams: null,
          label: 'Inserat öffnen',
        };
  });
  /** Verkauf zu diesem Gespräch, sofern Vinted dafür einen Versandschein anbietet oder hält. */
  readonly conversationSale = computed(() => {
    const conversation = this.conversation();
    if (!conversation) return null;
    const sale = this.store
      .snapshot()
      ?.sales?.items.find((entry) => entry.conversationId === conversation.id);
    if (!sale || (sale.saleState !== 'sold' && sale.saleState !== 'shipped')) return null;
    return sale.shippingLabelAction ||
      sale.shippingDeadline ||
      this.shippingLabels.findForSale(sale)
      ? sale
      : null;
  });
  readonly partnerProfileUrl = computed(() => {
    const conversation = this.conversation();
    const partnerId = conversation?.partnerId?.trim();
    if (partnerId) {
      return `https://www.vinted.de/member/${encodeURIComponent(partnerId)}`;
    }
    return null;
  });
  readonly transcript = computed(() =>
    [...(this.store.messages()?.items ?? [])].reverse().sort((first, second) => {
      const firstDate = Date.parse(first.occurredAt ?? '');
      const secondDate = Date.parse(second.occurredAt ?? '');
      if (!Number.isFinite(firstDate)) return Number.isFinite(secondDate) ? 1 : 0;
      if (!Number.isFinite(secondDate)) return -1;
      return firstDate - secondDate;
    }),
  );
  readonly datedTranscript = computed(() =>
    // Kaufbelege bleiben für die Verhandlungssperre erhalten, sind aber kein Chattext.
    this.transcript()
      .filter((entry) => entry.messageType !== 'purchase')
      .map((entry, index, entries) => ({
        entry,
        startsDay:
          index === 0 ||
          this.messageDay(entry.occurredAt) !== this.messageDay(entries[index - 1].occurredAt),
      })),
  );
  readonly lastActiveLabel = computed(() => {
    const timestamp = this.conversation()?.lastActiveAt;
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
  private readonly failedRequest = signal<{
    key: string | null;
    kind: 'message' | 'conversation';
  } | null>(null);
  readonly retryKind = computed(() =>
    this.failedRequest()?.key === this.conversationKey() ? this.failedRequest()?.kind : undefined,
  );
  private handledQuery: string | null = null;
  private selectingFavorite = false;
  private clearedForFavorite = false;
  private selectingQuery: string | null = null;
  private lastQuery: string | null = null;
  private reading: ReadingPosition | null = null;
  private prepending: ReadingPosition | null = null;
  private focusConversation: string | null = null;
  private focusListRow: string | null = null;
  private revealListRow: string | null = null;

  constructor() {
    this.inbox.onRefresh(() => void this.accountList.refresh());
    effect((onCleanup) => {
      const query = this.search().trim().slice(0, 160);
      if (!this.accountList.active()) return;
      this.conversationFilter();
      this.conversationSort();
      this.pinnedConversation.set(null);
      const handle = setTimeout(() => this.accountSearch.set(query), 220);
      onCleanup(() => clearTimeout(handle));
    });
    effect((onCleanup) => {
      const lookup = this.conversationItemLookup();
      if (!lookup) {
        this.resolvedConversationItem.set(null);
        return;
      }
      let current = true;
      onCleanup(() => (current = false));
      void this.marketplaceApi
        .readConversationItemTarget(lookup.scope, lookup.conversationId, lookup.itemId)
        .then((target) => {
          if (current) this.resolvedConversationItem.set({ lookup, target });
        })
        .catch((error: unknown) => {
          if (current)
            this.logger.warn('Das Ziel des Vinted-Artikels konnte nicht geladen werden!', error);
        });
    });
    const clock = setInterval(() => this.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
    effect(() => {
      const account = this.store.selectedConnection();
      if (account?.executionMode === 'cloud')
        untracked(() => void this.shippingLabels.load(account));
    });
    // Die Warteschlange kennt den bestätigten Versand vor dem nächsten Postfachimport.
    const requestedImageReads = new Set<string>();
    effect(() => {
      const conversation = this.conversation();
      if (
        !conversation ||
        this.isRefreshingConversation() ||
        this.retryingMessageId() ||
        (this.store.selectedConnection()?.executionMode === 'local' && this.local.busy())
      )
        return;
      const importedImages = new Set(
        this.transcript()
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
      const count = this.transcript().filter((entry) => entry.direction === 'outbound').length;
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
      this.context();
      const key = this.conversationKey();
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
    effect(() => {
      const key = this.conversationKey();
      const entry = this.store.selectedConversationEntry();
      untracked(() => {
        if (!key) this.savedConversation.set(null);
        else if (entry) {
          const previous = this.savedConversation();
          this.savedConversation.set({
            key,
            entry: preserveConversationMetadata(
              entry,
              previous?.key === key ? previous.entry : null,
            ),
          });
        } else if (this.savedConversation()?.key !== key) this.savedConversation.set(null);
      });
    });
    effect(() => {
      const query = this.query();
      const accountId = query.get('connectionId');
      const conversationId = query.get('conversationId');
      const accounts = this.store.connections();
      const selected = this.store.selectedConnection();
      const snapshot = this.store.snapshot();
      const loading = this.store.loading() || this.store.loadingSnapshot();
      const canManage = this.store.canManage();
      const signature = JSON.stringify([accountId, conversationId]);
      if (signature !== this.lastQuery) {
        this.lastQuery = signature;
        this.handledQuery = null;
        this.selectingQuery = null;
        this.notice.set(null);
        this.pinnedConversation.set(null);
      }
      if (!accountId || !conversationId || signature === this.handledQuery || loading) return;
      if (!canManage) return;
      const account = accounts.find((item) => item.connectionId === accountId);
      if (!account) {
        this.handledQuery = signature;
        this.notice.set('Das verlinkte Gespräch ist für dieses Konto nicht verfügbar.');
        return;
      }
      if (selected?.connectionId !== accountId) {
        if (this.selectingQuery !== signature) {
          this.selectingQuery = signature;
          untracked(
            () => void this.store.selectConnection(accountId, !this.accountList.showAllAccounts()),
          );
        }
        return;
      }
      this.handledQuery = signature;
      const context = this.context();
      const revision = this.openRevision;
      const entry = snapshot?.conversations.items.find((item) => item.id === conversationId);
      untracked(() => {
        const resolve = entry
          ? Promise.resolve(entry)
          : this.store.readStoredConversation(conversationId);
        void resolve.then((target) => {
          if (
            this.lastQuery !== signature ||
            this.context() !== context ||
            this.openRevision !== revision
          )
            return;
          if (!target) {
            this.notice.set('Das verlinkte Gespräch ist für dieses Konto nicht verfügbar.');
            return;
          }
          this.revealListRow = this.entryKey(target);
          if (this.accountList.showAllAccounts()) this.pinnedConversation.set(target);
          void this.openConversation(target, true, true);
        });
      });
    });
    effect(() => {
      const query = this.query();
      const accountId = query.get('connectionId');
      const favoriteId = query.get('favoriteId');
      const accounts = this.store.connections();
      const selected = this.store.selectedConnection();
      const loading = this.store.loading() || this.store.loadingSnapshot();
      const signature =
        favoriteId && accountId && !query.get('conversationId')
          ? JSON.stringify([accountId, favoriteId])
          : null;
      if (signature !== this.favoriteQuery) {
        this.favoriteQuery = signature;
        this.favoriteDraftOpen.set(true);
        this.selectingFavorite = false;
        this.clearedForFavorite = false;
      }
      if (!signature || !accountId || loading || !this.store.canManage()) return;
      if (!accounts.some((item) => item.connectionId === accountId)) {
        this.notice.set('Der verlinkte Favorit ist für dieses Konto nicht verfügbar.');
        return;
      }
      if (selected?.connectionId !== accountId) {
        if (!this.selectingFavorite) {
          this.selectingFavorite = true;
          untracked(
            () => void this.store.selectConnection(accountId, !this.accountList.showAllAccounts()),
          );
        }
        return;
      }
      if (!this.clearedForFavorite) {
        this.clearedForFavorite = true;
        untracked(() => {
          this.openRevision++;
          this.openingConversation.set(null);
          this.store.clearConversation();
        });
      }
    });
    afterEveryRender(() => {
      this.restoreReadingPosition();
    });
  }

  async openConversation(
    entry: MarketplaceEntry,
    readProvider = true,
    shouldFocus = false,
  ): Promise<void> {
    this.favoriteDraftOpen.set(false);
    const revision = ++this.openRevision;
    if (
      this.accountList.showAllAccounts() &&
      this.store.selectedConnection()?.connectionId !== entry.connectionId
    ) {
      await this.store.selectConnection(entry.connectionId, false);
      if (revision !== this.openRevision) return;
    }
    const account = this.store.selectedConnection();
    if (
      !this.store.canManage() ||
      entry.workspaceId !== account?.workspaceId ||
      entry.connectionId !== account.connectionId
    )
      return;
    if (!this.store.snapshot()?.conversations.items.some((item) => item.id === entry.id)) {
      const target = await this.store.readStoredConversation(entry.id);
      if (
        !target ||
        revision !== this.openRevision ||
        this.store.selectedConnection()?.connectionId !== entry.connectionId
      )
        return;
      entry = target;
    }
    this.notice.set(null);
    this.failedRequest.set(null);
    this.focusConversation = shouldFocus ? JSON.stringify([this.context(), entry.id]) : null;
    const context = this.context();
    const key = JSON.stringify([context, entry.id]);
    const previous = this.savedConversation();
    this.savedConversation.set({
      key,
      entry: preserveConversationMetadata(entry, previous?.key === key ? previous.entry : null),
    });
    this.conversationRead.set({ key, error: null, observedAt: null });
    this.openingConversation.set({ context, id: entry.id });
    const isCurrent = () =>
      context === this.context() &&
      revision === this.openRevision &&
      this.store.selectedConversationId() === entry.id;
    try {
      await this.store.openConversation(entry.id, readProvider ? isCurrent : undefined);
      if (readProvider && !this.store.error() && isCurrent()) {
        // Je Ansicht läuft nur ein Abruf gleichzeitig. Veraltete
        // Auswahlen warten dessen Ende ab und starten anschließend keinen Abruf.
        const read = this.providerRead.then(async () => {
          if (!isCurrent()) return;
          const result =
            account.executionMode === 'local'
              ? await this.local.openInboxConversation(entry.id, isCurrent)
              : await this.store.refreshCloudConversation(entry.id, isCurrent);
          if (!isCurrent()) return;
          if (result.status === 'failed') {
            this.conversationRead.set({ key, error: result.error, observedAt: null });
          } else if (result.status === 'success') {
            const refreshError = this.store.error();
            if (
              account.executionMode === 'local' &&
              !this.store.snapshot()?.conversations.items.some((item) => item.id === entry.id)
            )
              await this.store.readStoredConversation(entry.id, true);
            if (!isCurrent()) return;
            await this.store.openConversation(entry.id);
            if (isCurrent() && !this.store.error())
              await this.store.markConversationRead(entry.id, result.observedAt, isCurrent);
            if (isCurrent())
              this.conversationRead.set({
                key,
                error: this.store.error() ?? refreshError,
                observedAt: result.observedAt,
              });
            if (isCurrent()) void this.accountList.refresh();
          }
        });
        this.providerRead = read;
        await read;
      }
    } finally {
      if (revision === this.openRevision) this.openingConversation.set(null);
    }
  }

  private filterCount(filter: ConversationFilter): number {
    if (
      filter === 'unread' &&
      (this.pagedInbox() || this.accountList.showAllAccounts()) &&
      !this.search().trim()
    )
      return this.inbox.count();
    if (this.accountList.active()) return this.accountList.page()?.filterCounts[filter] ?? 0;
    return (this.store.snapshot()?.conversations.items ?? []).filter((entry) =>
      this.matchesFilter(this.store.withConversationReadState(entry), filter),
    ).length;
  }

  private matchesFilter(entry: MarketplaceEntry, filter: ConversationFilter | null): boolean {
    switch (filter) {
      case 'unread':
        return entry.unread === true;
      case 'questions':
        return entry.text?.includes('?') === true && this.messageKind(entry) === 'text';
      case 'negotiating':
        return (
          this.messageKind(entry) === 'offer' ||
          entry.offerStatus === 'pending' ||
          entry.transactionStatus === 'negotiating'
        );
      case 'sold':
        return (
          ['sold', 'completed', 'transaction_completed'].includes(entry.transactionStatus ?? '') ||
          entry.eventType === 'transaction_completed'
        );
      case 'system':
        return (
          this.messageKind(entry) === 'system' || /^(?:vinted|support_vinted)$/i.test(entry.title)
        );
      default:
        return true;
    }
  }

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
    const key = this.conversationKey();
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
    if (confirmed && this.conversationKey() === key) {
      this.messaging.dismissUnconfirmedImage(message.id);
      this.focusConversation = key;
    }
  }

  async retryMessage(message: LocalQueuedMessage): Promise<void> {
    const account = this.store.selectedConnection();
    const conversation = this.conversation();
    const key = this.conversationKey();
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
        if (key !== this.conversationKey() || this.conversationReadError() || this.store.error())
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
          this.transcript().some(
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
        if (!confirmed || key !== this.conversationKey()) return;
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
    const key = this.conversationKey();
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
      key === this.conversationKey() &&
      text === this.composer.controls.text.value.trim() &&
      attachment === this.attachment()
    ) {
      this.composer.reset();
      this.clearAttachment();
      void this.actionOverview.refresh();
    }
  }
  async approveInbox(): Promise<void> {
    const account = this.store.selectedConnection();
    const context = this.context();
    if (
      !account ||
      account.executionMode !== 'local' ||
      !context ||
      this.local.busy() ||
      !this.local.hasValidBinding()
    )
      return;
    const accepted = await this.dialog.frage({
      titel: 'Nachrichtenzugriff erlauben?',
      text: `Flipbase darf die Gesprächsliste und bereits gelesene Nachrichten von "${account.displayName}" über dieses Browserprofil übernehmen. Automatische Abrufe öffnen keine ungelesenen Verläufe. Wenn Du ein Gespräch bewusst öffnest, wird dessen Verlauf abgerufen. Es werden keine Nachrichten gesendet. Die vorhandene Freigabe gilt weiterhin bis zu ihrem Ablauf und kann in der Kontoverwaltung widerrufen werden.`,
      bestaetigenText: 'Nachrichtenzugriff erlauben',
    });
    if (accepted && context === this.context()) await this.local.approveInbox();
  }

  /** Sobald das Gespräch auf Vinted besteht, ersetzt der echte Chat den Entwurf. */
  openFavoriteConversation(connectionId: string, conversationId: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { connectionId, conversationId, favoriteId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  closeFavoriteDraft(): void {
    this.favoriteDraftOpen.set(false);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { favoriteId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  backToList(): void {
    this.openRevision++;
    this.openingConversation.set(null);
    const entry = this.conversation();
    this.focusListRow = entry ? this.entryKey(entry) : null;
    this.focusConversation = null;
    this.store.clearConversation();
  }

  async retryMessages(): Promise<void> {
    const entry = this.conversation();
    this.failedRequest.set(null);
    if (entry) await this.openConversation(entry);
  }

  async retryFailedRequest(): Promise<void> {
    if (this.retryKind() === 'message') await this.loadOlderMessages();
    else if (this.retryKind() === 'conversation') await this.loadMoreConversations();
    else await this.retryMessages();
  }

  async loadMoreConversations(): Promise<void> {
    if (this.accountList.active()) return this.accountList.loadMore();
    const key = this.conversationKey();
    const context = this.context();
    this.failedRequest.set(null);
    await this.store.loadMore('conversation');
    if (context === this.context() && key === this.conversationKey() && this.store.error())
      this.failedRequest.set({ key, kind: 'conversation' });
  }

  captureReadingPosition(): void {
    const log = this.log()?.nativeElement;
    const key = this.conversationKey();
    if (!log || !key) return;
    this.reading = {
      key,
      height: log.scrollHeight,
      top: log.scrollTop,
      atBottom: log.scrollHeight - log.clientHeight - log.scrollTop <= 24,
      items: this.transcript()
        .map((item) => item.id)
        .concat(this.queuedMessages().map((message) => `queue:${message.id}:${message.state}`))
        .join(':'),
    };
  }

  async loadOlderMessages(): Promise<void> {
    if (this.store.loadingPage() || !this.store.messages()?.nextCursor) return;
    const key = this.conversationKey();
    this.failedRequest.set(null);
    this.captureReadingPosition();
    this.prepending = this.reading;
    await this.store.loadMore('message');
    if (key === this.conversationKey() && this.store.error())
      this.failedRequest.set({ key, kind: 'message' });
  }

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
    const conversation = this.conversation();
    if (
      !account ||
      !conversation ||
      !this.context() ||
      !this.store.canManage() ||
      this.store.loadingMessages() ||
      this.isRefreshingConversation() ||
      this.conversationReadError() ||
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
      this.transcript().some((message) => message.negotiationEvent?.confirmed)
    )
      return false;
    const offers = this.transcript().filter((message) => this.messageKind(message) === 'offer');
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

  private restoreReadingPosition(): void {
    if (this.revealListRow) {
      const row = [
        ...this.host.nativeElement.querySelectorAll<HTMLElement>('[data-conversation-row]'),
      ].find((item) => item.dataset['conversationKey'] === this.revealListRow);
      if (row) {
        row.scrollIntoView?.({ block: 'nearest' });
        this.revealListRow = null;
      }
    }
    if (this.focusListRow && !this.store.selectedConversationId()) {
      const row = [
        ...this.host.nativeElement.querySelectorAll<HTMLElement>('[data-conversation-row]'),
      ].find((item) => item.dataset['conversationKey'] === this.focusListRow);
      (row?.querySelector<HTMLElement>('button') ?? this.listHeading()?.nativeElement)?.focus({
        preventScroll: true,
      });
      this.focusListRow = null;
    }
    const key = this.conversationKey();
    if (this.focusConversation === key && key && this.heading() && !this.isOpeningConversation()) {
      this.heading()?.nativeElement.focus({ preventScroll: true });
      this.focusConversation = null;
    }
    const log = this.log()?.nativeElement;
    if (!key || !log) {
      this.reading = null;
      this.prepending = null;
      return;
    }
    if (this.store.loadingMessages()) return;
    const items = this.transcript()
      .map((item) => item.id)
      .concat(this.queuedMessages().map((message) => `queue:${message.id}:${message.state}`))
      .join(':');
    if (this.prepending?.key === key && this.store.loadingPage() !== 'message') {
      log.scrollTop = this.prepending.top + Math.max(0, log.scrollHeight - this.prepending.height);
      this.prepending = null;
    } else if (this.reading?.key !== key) {
      log.scrollTop = log.scrollHeight;
    } else if (this.reading.items !== items && !this.prepending) {
      log.scrollTop = this.reading.atBottom ? log.scrollHeight : this.reading.top;
    }
    this.captureReadingPosition();
  }
}
