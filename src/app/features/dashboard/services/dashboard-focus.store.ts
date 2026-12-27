import { Injectable, computed, inject, linkedSignal, resource } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { LastOverviewStartService } from '../../../core/services/last-overview-start.service';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../../core/services/marketplace-settings.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { VintedShippingService } from '../../fulfillment/vinted-shipping.service';
import { SaleDraftService } from '../../sales/services/sale-draft.service';
import { EbayAccountApiService } from '../../marketplaces/ebay/services/ebay-account-api.service';
import { MarketplaceApiService } from '../../marketplaces/shared/services/marketplace-api.service';
import { MarketplaceOverviewService } from '../../marketplaces/overview/services/marketplace-overview.service';
import { VintedListingDraftService } from '../../marketplaces/vinted/listings/services/vinted-listing-draft.service';
import { VintedWorkspaceCacheService } from '../../marketplaces/vinted/services/vinted-workspace-cache.service';
import { VintedInboxUnreadCountStore } from '../../marketplaces/vinted/messages/services/vinted-inbox-unread-count.store';

const platforms = ['vinted', 'ebay', 'kleinanzeigen'] as const;

/** Bleibt zwischen Besuchen erhalten. Nur die geöffnete Übersicht aktiviert einen neuen Kontext. */
@Injectable({ providedIn: 'root' })
export class DashboardFocusStore {
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(MarketplaceSettingsService);
  private readonly start = inject(LastOverviewStartService);
  private readonly overview = inject(MarketplaceOverviewService);
  private readonly vinted = inject(MarketplaceApiService);
  private readonly cache = inject(VintedWorkspaceCacheService);
  private readonly ebay = inject(EbayAccountApiService);
  private readonly drafts = inject(VintedListingDraftService);
  private readonly sales = inject(SaleDraftService);
  private readonly shipping = inject(VintedShippingService);
  private readonly unread = inject(VintedInboxUnreadCountStore);
  private readonly visited = new Set<string>();
  private checkedAt = 0;
  private unreadRevision = 0;

  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (!(event instanceof NavigationEnd)) return;
        const area = event.urlAfterRedirects.split(/[/?#]/)[1];
        if (area !== 'dashboard') this.visited.add(area);
      });
  }

  readonly enabled = computed(
    () =>
      this.settings.ready()
        ? platforms.filter((platform) => this.settings.isMarketplaceEnabled(platform))
        : (this.start.overview()?.marketplaces ?? []),
    { equal: (a, b) => a.join() === b.join() },
  );
  readonly context = computed(
    () => {
      const access = this.workspace.readContext();
      if (!access || this.workspace.currentWorkspace()?.archived_at || !this.settings.ready())
        return;
      return { access, enabled: this.enabled() };
    },
    { equal: (a, b) => a?.access === b?.access && a?.enabled === b?.enabled },
  );
  private readonly active = linkedSignal({ source: this.context, computation: () => false });
  private readonly scope = computed(() => (this.active() ? this.context() : undefined));
  readonly workspaceId = computed(() => this.scope()?.access.workspaceId);

  private readonly groups = platforms.map((platform) => ({
    platform,
    data: resource({
      params: () => (this.enabled().includes(platform) ? this.scope() : undefined),
      loader: async ({ params }) => {
        const revision = this.cache.connectionRevision();
        const accounts = await this.overview.loadAccounts(
          params.access.workspaceId,
          platform,
          false,
        );
        return { accounts, revision, ebayKey: this.ebay.connectionKey() };
      },
    }),
  }));
  readonly platforms = computed(() =>
    this.groups.map(({ platform, data }) => {
      const result = data.hasValue() ? data.value() : null;
      let valid = !!result;
      if (result && platform === 'ebay') valid = result.ebayKey === this.ebay.connectionKey();
      if (result && platform === 'vinted' && result.revision !== this.cache.connectionRevision()) {
        const access = this.scope()?.access;
        const cached = this.cache.getConnections(
          JSON.stringify([access?.scope.userId, access?.workspaceId]),
        );
        const current = cached?.connections.filter((c) => c.marketplace === 'vinted');
        valid =
          !!cached?.canManage &&
          current?.length === result.accounts.length &&
          current.every((connection) =>
            result.accounts.some(
              (account) =>
                account.connectionId === connection.connectionId &&
                account.externalAccountId === connection.externalAccountId &&
                account.status === connection.status &&
                !!account.accountBanned === !!connection.accountBanned,
            ),
          );
      }
      return {
        platform,
        accounts: valid && result ? result.accounts : [],
        loading: !valid && !data.error(),
        stale: !!result && !valid && !data.isLoading(),
        error: data.error(),
      };
    }),
  );

  private connected(platform: MarketplaceId) {
    return computed(
      () => {
        const scope = this.scope();
        if (!scope?.enabled.includes(platform)) return;
        const accounts = this.platforms().find((g) => g.platform === platform)?.accounts ?? [];
        const connected = accounts.find(
          (a) =>
            a.workspaceId === scope.access.workspaceId &&
            a.status === 'connected' &&
            !a.accountBanned &&
            a.connectionStatus?.tone !== 'caution',
        );
        if (!connected) return;
        return {
          scope,
          workspaceId: connected.workspaceId,
          connectionId: connected.connectionId,
          identity: JSON.stringify(
            accounts.map((a) => [
              a.connectionId,
              a.externalAccountId,
              a.authorizationVersion,
              a.status,
              a.accountBanned,
            ]),
          ),
        };
      },
      { equal: (a, b) => a?.scope === b?.scope && a?.identity === b?.identity },
    );
  }
  private readonly vintedAccount = this.connected('vinted');
  readonly conversations = resource({
    params: this.vintedAccount,
    loader: async ({ params }) =>
      (
        await this.vinted.readVintedList({
          workspaceId: params.workspaceId,
          kind: 'conversation',
          filter: 'unread',
        })
      ).filterCounts,
  });
  readonly messages = resource({
    params: this.connected('ebay'),
    loader: async ({ params }) =>
      (
        await this.ebay.loadInbox(
          { workspaceId: params.workspaceId, connectionId: params.connectionId },
          'FROM_MEMBERS',
          true,
        )
      ).total,
  });
  readonly saleRequest = resource({
    params: this.scope,
    loader: async ({ params }) => {
      await this.sales.load(params.access.workspaceId);
      return params;
    },
  });
  readonly draftCount = resource({
    params: this.vintedAccount,
    loader: async ({ params }) => {
      const page = await this.drafts.list(params.workspaceId);
      return { count: page.items.length, more: !!page.nextCursor };
    },
  });
  readonly vintedParcels = resource({
    params: this.vintedAccount,
    loader: async ({ params }) =>
      (await this.shipping.list(params.workspaceId, true)).items.map((item) => ({
        id: item.id,
        platform: item.platform,
        order_number: item.number,
        item_title: item.title,
      })),
  });

  refreshChangedAccounts(): void {
    for (const group of this.platforms()) {
      if (group.stale)
        this.groups.find((entry) => entry.platform === group.platform)?.data.reload();
    }
  }

  refresh(today: Date): void {
    if (!this.context()) return;
    const now = Date.now();
    const full =
      !this.active() ||
      now - this.checkedAt >= 30_000 ||
      new Date(this.checkedAt).toDateString() !== today.toDateString();
    if (full) this.checkedAt = now;
    const marketplaces = full || this.visited.has('settings') || this.visited.has('marketplaces');
    const sales = marketplaces || this.visited.has('sales') || this.visited.has('store');
    const inbox = marketplaces || this.unreadRevision !== this.unread.revision();
    const shipping = sales || this.visited.has('fulfillment');
    const listings = marketplaces || this.visited.has('listings') || this.visited.has('catalog');
    this.visited.clear();
    this.unreadRevision = this.unread.revision();
    if (!this.active()) {
      this.active.set(true);
      return;
    }
    for (const { data, platform } of this.groups) {
      const current = this.platforms().find((group) => group.platform === platform);
      if (marketplaces || current?.loading || data.error()) data.reload();
    }
    if (inbox || this.conversations.error()) this.conversations.reload();
    if (marketplaces || this.messages.error()) this.messages.reload();
    if (sales || this.saleRequest.error() || this.sales.loadError()) this.saleRequest.reload();
    if (listings || this.draftCount.error()) this.draftCount.reload();
    if (shipping || this.vintedParcels.error()) this.vintedParcels.reload();
  }
}
