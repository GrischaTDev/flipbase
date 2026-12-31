import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
} from '@angular/core';
import {
  LucideChevronRight,
  LucideExternalLink,
  LucideMessageCircle,
  LucideRefreshCw,
  LucideShoppingBag,
} from '@lucide/angular';
import type { CreatePurchasePayload } from '../../../../../../core/models/purchase-entry';
import { PurchaseService } from '../../../../../../core/services/purchase.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import {
  VintedBuyerService,
  VintedBuyerRateLimitError,
  type VintedBuyerOrderDetail,
} from '../../../accounts/services/vinted-buyer.service';
import { vintedPurchaseDate, vintedPurchaseDraft } from '../../models/vinted-purchase-draft';
import {
  VintedPurchasesService,
  type VintedPurchaseRow,
} from '../../services/vinted-purchases.service';

interface Review {
  order: VintedPurchaseRow;
  detail: VintedBuyerOrderDetail;
  draft: CreatePurchasePayload | null;
}

@Component({
  selector: 'app-vinted-purchases',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CurrencyPipe,
    DatePipe,
    LucideChevronRight,
    LoadingIndicatorComponent,
    ModalShellComponent,
    ProductThumbnailComponent,
  ],
  templateUrl: './vinted-purchases.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedPurchasesComponent {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly workspace = inject(WorkspaceService);
  private readonly buyer = inject(VintedBuyerService);
  private readonly purchases = inject(PurchaseService);
  private readonly stored = inject(VintedPurchasesService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  readonly date = vintedPurchaseDate;
  readonly icons = {
    chat: LucideMessageCircle,
    external: LucideExternalLink,
    refresh: LucideRefreshCw,
    purchase: LucideShoppingBag,
  };

  readonly scope = computed(() => {
    const account = this.accounts.selectedConnection();
    const context = this.workspace.readContext();
    if (
      !account ||
      !context ||
      context.workspaceId !== account.workspaceId ||
      !this.workspace.canManageMarketplaceAccounts()
    )
      return null;
    return {
      account,
      context,
      version: this.accounts.selectionVersion(),
      key: JSON.stringify([account.connectionId, account.externalAccountId, account.executionMode]),
      available:
        account.executionMode === 'cloud' &&
        !!account.externalAccountId &&
        account.status === 'connected' &&
        !account.accountBanned,
    };
  });
  readonly list = computed(() => this.stored.lists().get(this.scope()?.key ?? ''));
  readonly busy = linkedSignal({ source: this.scope, computation: (): string | null => null });
  readonly review = linkedSignal({ source: this.scope, computation: (): Review | null => null });

  async load(page = 1): Promise<void> {
    const scope = this.scope();
    if (!scope?.available || this.busy() || this.review()) return;
    this.busy.set(page === 1 ? 'refresh' : 'more');
    try {
      const result = await this.buyer.readOrders(scope.account, page);
      if (this.destroy.destroyed || scope !== this.scope()) return;
      const linked = await this.stored.linkOrders(scope.account, result.orders);
      if (this.destroy.destroyed || scope !== this.scope()) return;
      const previous = page === 1 ? [] : (this.list()?.orders ?? []);
      const orders = new Map([...previous, ...linked].map((order) => [order.orderUuid, order]));
      this.stored.lists.update((lists) =>
        new Map(lists).set(scope.key, {
          orders: [...orders.values()],
          nextPage: result.hasMore ? page + 1 : null,
        }),
      );
    } catch (error) {
      if (!this.destroy.destroyed && scope === this.scope())
        this.showReadError(error, 'Deine Käufe konnten nicht geladen werden. Versuche es erneut.');
    } finally {
      if (scope === this.scope()) this.busy.set(null);
    }
  }

  async show(order: VintedPurchaseRow): Promise<void> {
    const scope = this.scope();
    if (!scope?.available || this.busy() || !this.list()?.orders.includes(order)) return;
    this.busy.set(order.orderUuid);
    try {
      const detail = await this.buyer.readOrder(scope.account, order.orderId);
      if (this.destroy.destroyed || scope !== this.scope()) return;
      const draft = vintedPurchaseDraft(order, detail, scope.account.externalAccountId);
      this.review.set({ order, detail, draft });
    } catch (error) {
      if (!this.destroy.destroyed && scope === this.scope())
        this.showReadError(
          error,
          'Die Bestellung konnte für dieses Vinted-Konto nicht bestätigt werden.',
        );
    } finally {
      if (scope === this.scope()) this.busy.set(null);
    }
  }

  private showReadError(error: unknown, fallback: string): void {
    this.toast.error(error instanceof VintedBuyerRateLimitError ? error.message : fallback);
  }

  async save(): Promise<void> {
    const scope = this.scope();
    const review = this.review();
    if (!scope?.available || this.busy() || !review?.draft || review.order.purchaseId) return;
    this.busy.set('save');
    try {
      const result = await this.purchases.createPurchase(review.draft);
      if (scope !== this.scope() || this.destroy.destroyed) return;
      if (
        !result.data ||
        result.data.workspace_id !== scope.account.workspaceId ||
        result.data.request_id !== review.order.orderUuid
      )
        throw new Error('Einkauf nicht bestätigt.');
      const list = this.list()!;
      const orders = list.orders.map((order) =>
        order === review.order ? { ...order, purchaseId: result.data.id } : order,
      );
      this.stored.lists.update((lists) => new Map(lists).set(scope.key, { ...list, orders }));
      this.review.set(null);
      this.toast.success('Einkauf als Entwurf gespeichert.');
    } catch {
      if (!this.destroy.destroyed && scope === this.scope())
        this.toast.error('Der Einkauf konnte nicht bestätigt werden. Aktualisiere deine Käufe.');
    } finally {
      if (scope === this.scope()) this.busy.set(null);
    }
  }
}
