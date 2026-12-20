import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
} from '@angular/core';
import {
  LucideChevronRight,
  LucideDynamicIcon,
  LucidePackage,
  LucideMail,
  LucideHandshake,
  LucideFilePenLine,
} from '@lucide/angular';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../../../core/services/marketplace-settings.service';
import { FulfillmentService } from '../../../../core/services/fulfillment.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { marketplacePlatformLabel } from '../../../../shared/models/marketplace-platform';
import { MarketplaceOverviewStore } from '../../../marketplaces/services/marketplace-overview.store';
import { MarketplaceApiService } from '../../../marketplaces/services/marketplace-api.service';
import { EbayAccountApiService } from '../../../marketplaces/services/ebay-account-api.service';
import { VintedListingDraftService } from '../../../marketplaces/services/vinted-listing-draft.service';

interface Target {
  label: string;
  count: number;
  link: string;
  more?: boolean;
}

@Component({
  selector: 'app-dashboard-focus',
  imports: [CardComponent, ButtonComponent, ModalShellComponent, LucideDynamicIcon],
  templateUrl: './dashboard-focus.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardFocusComponent {
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(MarketplaceSettingsService);
  private readonly orders = inject(FulfillmentService);
  private readonly overview = inject(MarketplaceOverviewStore);
  private readonly vinted = inject(MarketplaceApiService);
  private readonly ebay = inject(EbayAccountApiService);
  private readonly drafts = inject(VintedListingDraftService);
  readonly arrow = LucideChevronRight;
  private readonly workspaceId = computed(() => {
    const ws = this.workspace.currentWorkspace();
    return ws && !ws.archived_at && this.settings.ready() ? ws.id : undefined;
  });
  private connected(platform: MarketplaceId) {
    const workspaceId = this.workspaceId();
    if (!workspaceId || !this.settings.isMarketplaceEnabled(platform)) return;
    return this.overview
      .platforms()
      .find((g) => g.platform === platform)
      ?.accounts.find(
        (a) =>
          a.workspaceId === workspaceId &&
          a.status === 'connected' &&
          !a.accountBanned &&
          a.connectionStatus?.tone !== 'caution',
      );
  }
  private readonly vintedId = computed(() => this.connected('vinted')?.workspaceId);
  private readonly ebayAccount = computed(() => this.connected('ebay'));
  readonly conversations = resource({
    params: this.vintedId,
    loader: async ({ params }) =>
      (
        await this.vinted.readVintedList({
          workspaceId: params,
          kind: 'conversation',
          filter: 'unread',
        })
      ).filterCounts,
  });
  readonly messages = resource({
    params: this.ebayAccount,
    loader: async ({ params }) =>
      (
        await this.ebay.loadInbox(
          { workspaceId: params.workspaceId, connectionId: params.connectionId },
          'FROM_MEMBERS',
          true,
        )
      ).total,
  });
  readonly draftCount = resource({
    params: this.vintedId,
    loader: async ({ params }) => {
      const page = await this.drafts.list(params);
      return { count: page.items.length, more: !!page.nextCursor };
    },
  });
  readonly loading = computed(
    () =>
      this.overview.platforms().some((g) => g.loading) ||
      this.conversations.isLoading() ||
      this.messages.isLoading() ||
      this.draftCount.isLoading() ||
      (!this.orders.loadError() && this.orders.loadedWorkspaceId() !== this.workspaceId()),
  );
  readonly incomplete = computed(
    () =>
      !!(
        this.conversations.error() ||
        this.messages.error() ||
        this.draftCount.error() ||
        this.orders.loadError() ||
        this.overview.platforms().some((g) => g.error)
      ),
  );
  readonly packages = computed(() => {
    const id = this.workspaceId();
    if (!id || this.orders.loadedWorkspaceId() !== id) return [];
    return this.orders
      .orders()
      .filter(
        (order) =>
          order.workspace_id === id &&
          (order.status === 'ready_to_pack' || order.status === 'label_printed'),
      );
  });
  readonly tasks = computed(() => {
    const counts = this.conversations.hasValue() ? this.conversations.value() : {};
    const draft = this.draftCount.hasValue() ? this.draftCount.value() : undefined;
    const shipping = new Map<string, number>();
    for (const order of this.packages()) {
      const label = marketplacePlatformLabel(order.platform);
      shipping.set(label, (shipping.get(label) ?? 0) + 1);
    }
    const inbox = '/marketplaces/vinted/messages';
    const rows = [
      {
        label: 'Pakete versenden',
        icon: LucidePackage,
        color: 2,
        targets: Array.from(shipping, ([label, count]) => ({ label, count, link: '/fulfillment' })),
      },
      {
        label: 'Nachrichten beantworten',
        icon: LucideMail,
        color: 0,
        targets: [
          { label: 'Vinted', count: counts.unread ?? 0, link: inbox },
          {
            label: 'eBay',
            count: this.messages.hasValue() ? this.messages.value() : 0,
            link: '/marketplaces/ebay/messages',
          },
        ],
      },
      {
        label: 'Verhandlungen prüfen',
        icon: LucideHandshake,
        color: 3,
        targets: [{ label: 'Vinted', count: counts.negotiating ?? 0, link: inbox }],
      },
      {
        label: 'Entwürfe prüfen',
        icon: LucideFilePenLine,
        color: 1,
        targets: [
          {
            label: 'Vinted',
            count: draft?.count ?? 0,
            more: draft?.more,
            link: '/marketplaces/vinted/listing-drafts',
          },
        ],
      },
    ];
    return rows
      .map((row) => {
        const targets: Target[] = row.targets.filter((t) => t.count > 0);
        return {
          ...row,
          targets,
          link: targets.length === 1 ? targets[0].link : null,
          count: targets.reduce((sum, t) => sum + t.count, 0),
          more: targets.some((t) => t.more),
          subtitle:
            targets.length > 2
              ? targets.length + ' Marktplätze'
              : targets
                  .map((t) => t.label + (targets.length > 1 ? ' (' + t.count + ')' : ''))
                  .join(' · '),
        };
      })
      .filter((row) => row.count > 0);
  });
  readonly total = computed(() => this.tasks().reduce((sum, t) => sum + t.count, 0));
  readonly choice = linkedSignal<string | null>(() => {
    this.workspaceId();
    return null;
  });
  readonly chosen = computed(() => this.tasks().find((row) => row.label === this.choice()));
  readonly packChannel = linkedSignal<string | null>(() => {
    this.chosen();
    return null;
  });
  readonly filteredPackages = computed(() =>
    this.packages().filter(
      (order) => marketplacePlatformLabel(order.platform) === this.packChannel(),
    ),
  );
}
