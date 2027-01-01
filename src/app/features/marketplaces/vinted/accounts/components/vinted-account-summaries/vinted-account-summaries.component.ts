import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import {
  LucideChevronRight,
  LucideCloud,
  LucideDynamicIcon,
  LucideHourglass,
  LucideLaptop,
  LucideLock,
  LucideShirt,
  LucideShoppingBag,
  LucideWallet,
} from '@lucide/angular';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { vintedAccountInitials, vintedAccountLabels } from '../../models/vinted-account-labels';
import { presentVintedCloudStatus } from '../../models/marketplace-presentation';
import type { VintedWalletBalance } from '../../models/vinted-wallet-balance';
import { VintedAccountPreviewsStore } from '../../services/vinted-account-previews.store';
import { VintedWalletBalanceStore } from '../../services/vinted-wallet-balance.store';
import { VintedFeedbackListComponent } from '../vinted-feedback-list/vinted-feedback-list.component';
import { VintedRatingComponent } from '../vinted-rating/vinted-rating.component';
import { VintedWalletBalanceComponent } from '../vinted-wallet-balance/vinted-wallet-balance.component';
import { VintedAccountPhoneStore } from '../../services/vinted-account-phone.store';
import { VintedAccountPhoneComponent } from '../vinted-account-phone/vinted-account-phone.component';

@Component({
  selector: 'app-vinted-account-summaries',
  imports: [
    VintedAccountPhoneComponent,
    CurrencyPipe,
    LucideDynamicIcon,
    CardComponent,
    ProductThumbnailComponent,
    VintedFeedbackListComponent,
    VintedRatingComponent,
    VintedWalletBalanceComponent,
  ],
  providers: [VintedAccountPreviewsStore, VintedAccountPhoneStore],
  templateUrl: './vinted-account-summaries.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedAccountSummariesComponent {
  readonly showReviews = input(false);
  readonly reviewTarget = input<{ connectionId: string; feedbackId: string } | null>(null);
  readonly previews = inject(VintedAccountPreviewsStore);
  readonly arrowIcon = LucideChevronRight;
  readonly cloudIcon = LucideCloud;
  readonly localIcon = LucideLaptop;
  readonly lockIcon = LucideLock;
  readonly listingIcon = LucideShirt;
  readonly saleIcon = LucideShoppingBag;
  readonly accountInitials = vintedAccountInitials;
  readonly presentStatus = presentVintedCloudStatus;
  readonly walletIcon = LucideWallet;
  readonly pendingIcon = LucideHourglass;
  // Nur in der Kontenübersicht bereitgestellt; die Bewertungsansicht zeigt keine Beträge.
  private readonly wallets = inject(VintedWalletBalanceStore, { optional: true });
  readonly walletBalances = computed<ReadonlyMap<string, VintedWalletBalance>>(() =>
    this.showReviews() ? new Map() : (this.wallets?.balances() ?? new Map()),
  );
  readonly walletTotals = computed(() =>
    this.showReviews() ? [] : (this.wallets?.totals() ?? []),
  );
  readonly labels = computed(() =>
    vintedAccountLabels(this.previews.tiles().map(({ connection }) => connection)),
  );
}
