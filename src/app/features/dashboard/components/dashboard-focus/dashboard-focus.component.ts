import { PurchaseService } from '../../../../core/services/purchase.service';
import { SaleDraftService } from '../../../sales/services/sale-draft.service';
import { EbaySaleActivityStore } from '../../../sales/services/ebay-sale-activity.store';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  effect,
  untracked,
  input,
} from '@angular/core';
import {
  LucideChevronRight,
  LucideCircleCheck,
  LucideCircleAlert,
  LucideMinus,
  LucideDynamicIcon,
  LucidePackage,
  LucideMail,
  LucideHandshake,
  LucideFilePenLine,
} from '@lucide/angular';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../../../core/services/marketplace-settings.service';
import { FulfillmentService } from '../../../../core/services/fulfillment.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { marketplacePlatformLabel } from '../../../../shared/models/marketplace-platform';

import { DashboardFocusStore } from '../../services/dashboard-focus.store';
import { VintedInboxUnreadCountStore } from '../../../marketplaces/services/vinted-inbox-unread-count.store';

interface Target {
  label: string;
  count: number;
  link: string;
  more?: boolean;
  params?: Record<string, string>;
}

@Component({
  selector: 'app-dashboard-focus',
  imports: [
    NgTemplateOutlet,
    CardComponent,
    ButtonComponent,
    ModalShellComponent,
    LucideDynamicIcon,
  ],
  templateUrl: './dashboard-focus.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardFocusComponent {
  readonly today = input.required<Date>();
  private readonly settings = inject(MarketplaceSettingsService);
  private readonly orders = inject(FulfillmentService);
  private readonly overview = inject(DashboardFocusStore);
  private readonly workspaceId = this.overview.workspaceId;
  private readonly conversations = this.overview.conversations;
  private readonly messages = this.overview.messages;
  private readonly vintedParcels = this.overview.vintedParcels;
  readonly draftCount = this.overview.draftCount;
  private readonly purchases = inject(PurchaseService);
  private readonly sales = inject(SaleDraftService);
  private readonly ebaySales = inject(EbaySaleActivityStore);
  readonly doneIcon = LucideCircleCheck;
  readonly warningIcon = LucideCircleAlert;
  readonly emptyIcon = LucideMinus;
  readonly arrow = LucideChevronRight;
  constructor() {
    effect(() => {
      const today = this.today();
      this.overview.context();
      untracked(() => this.overview.refresh(today));
    });
    inject(VintedInboxUnreadCountStore).onRefresh(() => this.conversations.reload());
    effect(() => this.overview.refreshChangedAccounts());
  }
  private source(platform: MarketplaceId, value: number | undefined, failed: boolean) {
    if (!this.workspaceId()) return 'loading';
    if (!this.settings.isMarketplaceEnabled(platform)) return 'inactive';
    const group = this.overview.platforms().find((g) => g.platform === platform);
    if (!group || group.loading) return 'loading';
    if (group.error || failed) return 'error';
    if (!group.accounts.length) return 'inactive';
    if (
      group.accounts.some(
        (a) =>
          a.status !== 'connected' ||
          a.accountBanned ||
          a.connectionStatus?.tone === 'caution' ||
          a.error,
      )
    )
      return 'partial';
    if (value === undefined) return 'loading';
    return 'ready';
  }
  readonly packages = computed(() => {
    const id = this.workspaceId();
    const legacy =
      id && this.orders.loadedWorkspaceId() === id
        ? this.orders
            .orders()
            .filter(
              (order) =>
                order.workspace_id === id &&
                (order.status === 'ready_to_pack' || order.status === 'label_printed'),
            )
        : [];
    const vinted = this.vintedParcels.hasValue() ? this.vintedParcels.value() : [];
    return [...legacy, ...vinted];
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
    const messages = this.messages.hasValue() ? this.messages.value() : undefined;
    const conversationState = (count: number | undefined) =>
      this.source(
        'vinted',
        count,
        !!this.conversations.error() || (this.conversations.hasValue() && count === undefined),
      );
    const id = this.workspaceId();
    const shippingGroup = this.settings.isMarketplaceEnabled('vinted')
      ? this.overview.platforms().find((group) => group.platform === 'vinted')
      : undefined;
    const salesReady = !!id && this.sales.loadedWorkspaceId() === id;
    const purchasesReady = !!id && this.purchases.loadedWorkspaceId() === id;
    const saleCount =
      (salesReady ? this.sales.drafts().length : 0) + this.ebaySales.drafts().length;
    const purchaseCount = purchasesReady
      ? this.purchases
          .purchases()
          .filter(
            (p) =>
              p.workspace_id === id &&
              p.receiving_status !== 'archived' &&
              p.entry_status === 'draft',
          ).length
      : 0;
    const rows = [
      {
        label: 'Pakete versenden',
        empty: 'Keine Pakete offen',
        sources: [
          this.orders.loadError() || shippingGroup?.error || this.vintedParcels.error()
            ? 'error'
            : !shippingGroup?.loading &&
                (!this.vintedParcels.isLoading() || this.vintedParcels.hasValue()) &&
                id &&
                this.orders.loadedWorkspaceId() === id
              ? 'ready'
              : 'loading',
        ],
        icon: LucidePackage,
        color: 2,
        targets: Array.from(shipping, ([label, count]) => ({ label, count, link: '/fulfillment' })),
      },
      {
        label: 'Nachrichten beantworten',
        empty: 'Keine ungelesenen Nachrichten',
        sources: [
          conversationState(counts.unread),
          this.source('ebay', messages, !!this.messages.error()),
        ],
        icon: LucideMail,
        color: 0,
        targets: [
          {
            label: 'Vinted',
            count: counts.unread ?? 0,
            link: inbox,
            params: { accountView: 'all-accounts', filter: 'unread' },
          },
          {
            label: 'eBay',
            count: messages ?? 0,
            link: '/marketplaces/ebay/messages',
            params: { filter: 'unread' },
          },
        ],
      },
      {
        label: 'Verhandlungen prüfen',
        empty: 'Keine laufenden Verhandlungen',
        sources: [conversationState(counts.negotiating)],
        icon: LucideHandshake,
        color: 3,
        targets: [
          {
            label: 'Vinted',
            count: counts.negotiating ?? 0,
            link: inbox,
            params: { accountView: 'all-accounts', filter: 'negotiating' },
          },
        ],
      },
      {
        label:
          saleCount && !purchaseCount && !draft?.count ? 'Verkäufe erfassen' : 'Entwürfe prüfen',
        empty: 'Keine Entwürfe',
        sources: [
          this.source('vinted', draft?.count, !!this.draftCount.error()),
          this.sales.loadError() || this.overview.saleRequest.error() || this.ebaySales.error()
            ? 'error'
            : !salesReady || (this.ebaySales.loading() && !this.ebaySales.connection())
              ? 'loading'
              : 'ready',
          this.purchases.loadError() ? 'error' : purchasesReady ? 'ready' : 'loading',
        ],
        icon: LucideFilePenLine,
        color: 1,
        targets: [
          { label: 'Verkäufe', count: saleCount, link: '/sales' },
          {
            label: 'Einkäufe',
            count: purchaseCount,
            link: '/purchases',
            params: { status: 'draft' },
          },
          {
            label: 'Vinted-Inserate',
            params: { accountView: 'all-accounts' },
            count: draft?.count ?? 0,
            more: draft?.more,
            link: '/marketplaces/vinted/listing-drafts',
          },
        ],
      },
    ];
    return rows.map((row) => {
      const targets: Target[] = row.targets.filter((t) => t.count > 0);
      const state = row.sources.includes('error')
        ? 'error'
        : row.sources.includes('partial')
          ? 'partial'
          : row.sources.includes('loading')
            ? 'loading'
            : row.sources.includes('ready')
              ? 'ready'
              : 'inactive';
      const hint = {
        ready: row.empty,
        loading: 'Wird geladen …',
        error: 'Daten nicht verfügbar',
        partial: 'Nicht alle Konten erreichbar',
        inactive: 'Kein Konto verbunden',
      }[state];
      return {
        ...row,
        state,
        hint,
        targets,
        link: targets.length === 1 ? targets[0].link : null,
        params: targets.length === 1 ? targets[0].params : undefined,
        count: targets.reduce((sum, t) => sum + t.count, 0),
        more: targets.some((t) => t.more),
        subtitle: targets
          .map(
            (t) => t.label + (targets.length > 1 ? ' (' + t.count + (t.more ? '+' : '') + ')' : ''),
          )
          .join(' · '),
      };
    });
  });
  readonly loading = computed(() => this.tasks().some((t) => t.state === 'loading'));
  readonly complete = computed(() =>
    this.tasks().every((t) => t.state === 'ready' || t.state === 'inactive'),
  );
  readonly total = computed(() => this.tasks().reduce((sum, t) => sum + t.count, 0));
  readonly choice = linkedSignal<string | null>(() => {
    this.workspaceId();
    return null;
  });
  readonly chosen = computed(() =>
    this.tasks().find((row) => row.count > 0 && row.label === this.choice()),
  );
  readonly packChannel = linkedSignal<string | null>(() => {
    this.chosen();
    return null;
  });
  readonly shippingChannel = computed(
    () =>
      this.packages().find((o) => marketplacePlatformLabel(o.platform) === this.packChannel())
        ?.platform,
  );
  readonly filteredPackages = computed(() =>
    this.packages().filter(
      (order) => marketplacePlatformLabel(order.platform) === this.packChannel(),
    ),
  );
}
