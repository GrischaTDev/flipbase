import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LucideHourglass, LucideUser, LucideWallet } from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { SummaryMetricComponent } from '../../../../shared/components/summary-metric/summary-metric.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { vintedAccountLabels } from '../../models/vinted-account-labels';
import type { VintedWalletBalance } from '../../models/vinted-wallet-balance';
import { VintedAccountPreviewsStore } from '../../services/vinted-account-previews.store';
import { VintedWalletBalanceStore } from '../../services/vinted-wallet-balance.store';
import { VintedFeedbackListComponent } from '../vinted-feedback-list/vinted-feedback-list.component';
import { VintedRatingComponent } from '../vinted-rating/vinted-rating.component';
import { VintedWalletBalanceComponent } from '../vinted-wallet-balance/vinted-wallet-balance.component';

@Component({
  selector: 'app-vinted-account-summaries',
  imports: [
    CurrencyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    ProductThumbnailComponent,
    VintedFeedbackListComponent,
    VintedRatingComponent,
    VintedWalletBalanceComponent,
    SummaryMetricComponent,
  ],
  providers: [VintedAccountPreviewsStore],
  templateUrl: './vinted-account-summaries.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedAccountSummariesComponent {
  readonly showReviews = input(false);
  readonly previews = inject(VintedAccountPreviewsStore);
  readonly userIcon = LucideUser;
  readonly walletIcon = LucideWallet;
  readonly pendingIcon = LucideHourglass;
  // Nur in der Kontenübersicht bereitgestellt; die Bewertungsansicht zeigt keine Beträge.
  private readonly wallets = inject(VintedWalletBalanceStore, { optional: true });
  readonly walletBalances = computed<ReadonlyMap<string, VintedWalletBalance>>(() =>
    this.showReviews() ? new Map() : (this.wallets?.balances() ?? new Map()),
  );
  readonly walletPayoutIds = computed<ReadonlySet<string>>(() =>
    this.showReviews() ? new Set() : (this.wallets?.payoutConnectionIds() ?? new Set()),
  );
  readonly walletTotals = computed(() =>
    this.showReviews() ? [] : (this.wallets?.totals() ?? []),
  );
  readonly labels = computed(() =>
    vintedAccountLabels(this.previews.tiles().map(({ connection }) => connection)),
  );
}
