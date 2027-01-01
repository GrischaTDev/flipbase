import { VintedRatingComponent } from '../../../accounts/components/vinted-rating/vinted-rating.component';
import { VintedShippingLabelActionsComponent } from '../../../sales/components/vinted-shipping-label-actions/vinted-shipping-label-actions.component';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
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
import { ReactiveFormsModule } from '@angular/forms';
import {
  LucideArrowLeft,
  LucideTag,
  LucideBot,
  LucideUser,
  LucideChevronRight,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { vintedAccountEntryKey } from '../../../accounts/models/vinted-account-list';
import { createVintedAccountList } from '../../../accounts/services/vinted-addressed-list';
import { VintedInboxUnreadCountStore } from '../../services/vinted-inbox-unread-count.store';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedLocalExtensionStore } from '../../../accounts/services/vinted-local-extension.store';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSearchInputComponent } from '../../../../../../shared/components/custom-search-input/custom-search-input.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../../../shared/components/custom-select/custom-select.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';
import { VintedOfferActionsComponent } from '../vinted-offer-actions/vinted-offer-actions.component';
import { VintedActionOverviewStore } from '../../../actions/services/vinted-action-overview.store';
import { VintedChatPendingBubbleComponent } from '../vinted-chat-pending-bubble/vinted-chat-pending-bubble.component';
import { VintedFavoriteDraftChatComponent } from '../vinted-favorite-draft-chat/vinted-favorite-draft-chat.component';
import { VintedBuyerOfferComponent } from '../vinted-buyer-offer/vinted-buyer-offer.component';
import { VintedConversationOfferComponent } from '../vinted-conversation-offer/vinted-conversation-offer.component';
import type { FavoriteChatDraftScope } from '../../models/vinted-favorite-chat-draft';
import { VintedConversation } from './vinted-conversation';
import { VintedMessageOutbox } from './vinted-message-outbox';
import { VintedMessagePresentation } from './vinted-message-presentation';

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

@Component({
  selector: 'app-vinted-messages',
  imports: [
    CurrencyPipe,
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    ReactiveFormsModule,
    BadgeComponent,
    VintedRatingComponent,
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
    VintedBuyerOfferComponent,
    VintedShippingLabelActionsComponent,
    NoticeBannerComponent,
  ],
  providers: [VintedActionOverviewStore],
  templateUrl: './vinted-messages.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 @container/inbox' },
})
export class VintedMessagesComponent {
  readonly userIcon = LucideUser;

  readonly store = inject(MarketplaceAccountStore);
  readonly chat = new VintedConversation();
  readonly presentation = new VintedMessagePresentation(this.chat);
  readonly outbox = new VintedMessageOutbox(
    this.chat,
    (entry) => this.openConversation(entry),
    (key) => {
      this.focusConversation = key;
    },
  );
  readonly local = inject(VintedLocalExtensionStore);
  readonly messaging = inject(VintedMessagingStore);
  readonly actionOverview = inject(VintedActionOverviewStore);

  private readonly route = inject(ActivatedRoute);
  private initialFilter(): ConversationFilter {
    const value = this.route.snapshot.queryParamMap.get('filter');
    return value === 'unread' || value === 'negotiating' ? value : 'all';
  }
  readonly search = signal('');
  readonly conversationFilter = signal<ConversationFilter | null>(this.initialFilter());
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

  private openRevision = 0;
  private providerRead: Promise<void> = Promise.resolve();

  private readonly dialog = inject(ConfirmDialogService);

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

  readonly backIcon = LucideArrowLeft;
  readonly notice = signal<string | null>(null);

  private readonly failedRequest = signal<{
    key: string | null;
    kind: 'message' | 'conversation';
  } | null>(null);
  readonly retryKind = computed(() =>
    this.failedRequest()?.key === this.chat.conversationKey()
      ? this.failedRequest()?.kind
      : undefined,
  );
  private handledQuery: string | null = null;
  private handledConnectionId: string | null = null;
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
    this.chat.trackItemLink();
    this.presentation.startClock();
    this.chat.trackShippingLabels();
    this.outbox.trackDelivery();
    this.chat.trackConversation();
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
      const context = this.chat.context();
      const revision = this.openRevision;
      const entry = snapshot?.conversations.items.find((item) => item.id === conversationId);
      untracked(() => {
        const resolve = entry
          ? Promise.resolve(entry)
          : this.store.readStoredConversation(conversationId);
        void resolve.then((target) => {
          if (
            this.lastQuery !== signature ||
            this.chat.context() !== context ||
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
          this.chat.openingConversation.set(null);
          this.store.clearConversation();
        });
      }
    });
    effect(() => {
      const query = this.query();
      const accountId = query.get('connectionId');
      const hasTarget = Boolean(query.get('conversationId') || query.get('favoriteId'));
      const accounts = this.store.connections();
      const loading = this.store.loading();
      const canManage = this.store.canManage();
      untracked(() => {
        if (!accountId || hasTarget) {
          this.handledConnectionId = null;
          return;
        }
        if (this.handledConnectionId === accountId || loading || !canManage || !accounts.length)
          return;
        this.handledConnectionId = accountId;
        const account = accounts.find((item) => item.connectionId === accountId);
        if (account) void this.selectLinkedConnection(accountId, account.workspaceId);
      });
    });
    afterEveryRender(() => {
      this.restoreReadingPosition();
    });
  }

  async openConversation(
    entry: MarketplaceEntry,
    readProvider = true,
    shouldFocus = false,
    afterBuyerOffer = false,
  ): Promise<void> {
    this.favoriteDraftOpen.set(false);
    this.clearPreviousLink(entry);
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
    this.focusConversation = shouldFocus ? JSON.stringify([this.chat.context(), entry.id]) : null;
    const context = this.chat.context();
    const key = JSON.stringify([context, entry.id]);
    this.chat.rememberConversation(key, entry);
    this.chat.conversationRead.set({ key, error: null, observedAt: null });
    this.chat.openingConversation.set({ context, id: entry.id });
    const isCurrent = () =>
      context === this.chat.context() &&
      revision === this.openRevision &&
      this.store.selectedConversationId() === entry.id;
    try {
      await this.store.openConversation(entry.id, readProvider ? isCurrent : undefined);
      if (readProvider && !this.store.error() && isCurrent()) {
        // Lokal teilen sich alle Abrufe einen Tab und laufen nacheinander. In der Cloud ersetzt
        // der neue Abruf den wartenden; die frühere Auswahl hört auf zu warten.
        const isLocal = account.executionMode === 'local';
        const read = (isLocal ? this.providerRead : Promise.resolve()).then(async () => {
          if (!isCurrent()) return;
          const result = isLocal
            ? await this.local.openInboxConversation(entry.id, isCurrent)
            : afterBuyerOffer
              ? await this.store.refreshCloudConversation(entry.id, isCurrent, true)
              : await this.store.refreshCloudConversation(entry.id, isCurrent);
          if (!isCurrent()) return;
          if (result.status === 'failed') {
            this.chat.conversationRead.set({ key, error: result.error, observedAt: null });
          } else if (result.status === 'success') {
            const refreshError = this.store.error();
            if (
              isLocal &&
              !this.store.snapshot()?.conversations.items.some((item) => item.id === entry.id)
            )
              await this.store.readStoredConversation(entry.id, true);
            if (!isCurrent()) return;
            await this.store.openConversation(entry.id);
            if (isCurrent() && !this.store.error())
              await this.store.markConversationRead(entry.id, result.observedAt, isCurrent);
            if (isCurrent())
              this.chat.conversationRead.set({
                key,
                error: this.store.error() ?? refreshError,
                observedAt: result.observedAt,
              });
            if (isCurrent()) void this.accountList.refresh();
          }
        });
        if (isLocal) this.providerRead = read;
        await read;
      }
    } finally {
      if (revision === this.openRevision) this.chat.openingConversation.set(null);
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
        return (
          entry.text?.includes('?') === true && this.presentation.messageKind(entry) === 'text'
        );
      case 'negotiating':
        return (
          this.presentation.messageKind(entry) === 'offer' ||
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
          this.presentation.messageKind(entry) === 'system' ||
          /^(?:vinted|support_vinted)$/i.test(entry.title)
        );
      default:
        return true;
    }
  }

  async approveInbox(): Promise<void> {
    const account = this.store.selectedConnection();
    const context = this.chat.context();
    if (
      !account ||
      account.executionMode !== 'local' ||
      !context ||
      this.local.busy() ||
      !this.local.hasValidBinding()
    )
      return;
    const accepted = await this.dialog.ask({
      title: 'Nachrichtenzugriff erlauben?',
      text: `Flipbase darf die Gesprächsliste und bereits gelesene Nachrichten von "${account.displayName}" über dieses Browserprofil übernehmen. Automatische Abrufe öffnen keine ungelesenen Verläufe. Wenn Du ein Gespräch bewusst öffnest, wird dessen Verlauf abgerufen. Es werden keine Nachrichten gesendet. Die vorhandene Freigabe gilt weiterhin bis zu ihrem Ablauf und kann in der Kontoverwaltung widerrufen werden.`,
      confirmLabel: 'Nachrichtenzugriff erlauben',
    });
    if (accepted && context === this.chat.context()) await this.local.approveInbox();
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

  // Ein stehen gebliebener Direktlink würde beim nächsten Klick dieselbe URL erneut öffnen.
  private clearPreviousLink(entry?: MarketplaceEntry): void {
    const query = this.query();
    const previous = query.get('conversationId');
    if (
      !query.has('favoriteId') &&
      (!previous || (previous === entry?.id && query.get('connectionId') === entry.connectionId))
    )
      return;
    this.favoriteQuery = null;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { favoriteId: null, conversationId: null, connectionId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  backToList(): void {
    this.clearPreviousLink();
    this.openRevision++;
    this.chat.openingConversation.set(null);
    const entry = this.chat.conversation();
    this.focusListRow = entry ? this.entryKey(entry) : null;
    this.focusConversation = null;
    this.store.clearConversation();
  }

  async retryMessages(): Promise<void> {
    const entry = this.chat.conversation();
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
    const key = this.chat.conversationKey();
    const context = this.chat.context();
    this.failedRequest.set(null);
    await this.store.loadMore('conversation');
    if (
      context === this.chat.context() &&
      key === this.chat.conversationKey() &&
      this.store.error()
    )
      this.failedRequest.set({ key, kind: 'conversation' });
  }

  captureReadingPosition(): void {
    const log = this.log()?.nativeElement;
    const key = this.chat.conversationKey();
    if (!log || !key) return;
    this.reading = {
      key,
      height: log.scrollHeight,
      top: log.scrollTop,
      atBottom: log.scrollHeight - log.clientHeight - log.scrollTop <= 24,
      items: this.chat
        .transcript()
        .map((item) => item.id)
        .concat(
          this.outbox.queuedMessages().map((message) => `queue:${message.id}:${message.state}`),
        )
        .join(':'),
    };
  }

  async loadOlderMessages(): Promise<void> {
    if (this.store.loadingPage() || !this.store.messages()?.nextCursor) return;
    const key = this.chat.conversationKey();
    this.failedRequest.set(null);
    this.captureReadingPosition();
    this.prepending = this.reading;
    await this.store.loadMore('message');
    if (key === this.chat.conversationKey() && this.store.error())
      this.failedRequest.set({ key, kind: 'message' });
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
    const key = this.chat.conversationKey();
    if (
      this.focusConversation === key &&
      key &&
      this.heading() &&
      !this.chat.isOpeningConversation()
    ) {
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
    const items = this.chat
      .transcript()
      .map((item) => item.id)
      .concat(this.outbox.queuedMessages().map((message) => `queue:${message.id}:${message.state}`))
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

  private async selectLinkedConnection(connectionId: string, workspaceId: string): Promise<void> {
    const selection = this.store.selectionVersion();
    await this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { connectionId: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      })
      .catch(() => false);
    if (
      !this.store
        .connections()
        .some((item) => item.connectionId === connectionId && item.workspaceId === workspaceId) ||
      selection !== this.store.selectionVersion()
    )
      return;
    if (this.store.selectedConnection()?.connectionId !== connectionId)
      await this.store.selectConnection(connectionId);
  }
}
