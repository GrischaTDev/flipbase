import { computed, effect, inject, signal, untracked } from '@angular/core';
import { LoggerService } from '../../../../../../core/services/logger.service';
import { VintedShippingLabelStore } from '../../../sales/services/vinted-shipping-label.store';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import type { AccountScope } from '../../../../shared/models/marketplace.models';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import {
  MarketplaceApiService,
  type VintedConversationItemTarget,
} from '../../../../shared/services/marketplace-api.service';
import { vintedPublicationIsOnline } from '../../../listings/models/vinted-publication-state';

function preserveConversationMetadata(
  entry: MarketplaceEntry,
  previous?: MarketplaceEntry | null,
): MarketplaceEntry {
  const samePartner = !entry.partnerId || entry.partnerId === previous?.partnerId ? previous : null;
  return {
    ...entry,
    itemId: entry.itemId ?? previous?.itemId ?? null,
    itemTitle: entry.itemTitle ?? previous?.itemTitle ?? null,
    itemImageUrl: entry.itemImageUrl ?? previous?.itemImageUrl ?? null,
    itemPrice: entry.itemPrice ?? previous?.itemPrice ?? null,
    itemCurrency: entry.itemCurrency ?? previous?.itemCurrency ?? null,
    partnerId: entry.partnerId ?? previous?.partnerId ?? null,
    lastActiveAt: entry.lastActiveAt ?? samePartner?.lastActiveAt ?? null,
    partnerFeedbackCount: entry.partnerFeedbackCount ?? samePartner?.partnerFeedbackCount ?? null,
    partnerFeedbackReputation:
      entry.partnerFeedbackReputation ?? samePartner?.partnerFeedbackReputation ?? null,
    transactionStatus: entry.transactionStatus ?? previous?.transactionStatus ?? null,
  };
}

interface ConversationItemLookup {
  readonly key: string;
  readonly scope: AccountScope;
  readonly conversationId: string;
  readonly itemId: string | null;
}

export class VintedConversation {
  private readonly store = inject(MarketplaceAccountStore);
  private readonly shippingLabels = inject(VintedShippingLabelStore);
  readonly conversationRead = signal<{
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
  readonly openingConversation = signal<{ context: string | null; id: string } | null>(null);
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
  private readonly marketplaceApi = inject(MarketplaceApiService);
  private readonly logger = inject(LoggerService);
  private readonly savedConversation = signal<{ key: string; entry: MarketplaceEntry } | null>(
    null,
  );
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

  trackItemLink(): void {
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
  }

  trackShippingLabels(): void {
    effect(() => {
      const account = this.store.selectedConnection();
      if (account?.executionMode === 'cloud')
        untracked(() => void this.shippingLabels.load(account));
    });
  }

  trackConversation(): void {
    effect(() => {
      const key = this.conversationKey();
      const entry = this.store.selectedConversationEntry();
      untracked(() => {
        if (!key) this.savedConversation.set(null);
        else if (entry) {
          this.rememberConversation(key, entry);
        } else if (this.savedConversation()?.key !== key) this.savedConversation.set(null);
      });
    });
  }

  rememberConversation(key: string, entry: MarketplaceEntry): void {
    const previous = this.savedConversation();
    this.savedConversation.set({
      key,
      entry: preserveConversationMetadata(entry, previous?.key === key ? previous.entry : null),
    });
  }
}
