import { CurrencyPipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import {
  LucideCamera,
  LucideClock,
  LucideCloud,
  LucideDynamicIcon,
  LucideExternalLink,
  LucideLaptop,
  LucideMapPin,
  LucideStar,
  LucideWallet,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { type BadgeTone } from '../../../../shared/components/badge/badge.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceConnection } from '../../models/marketplace.models';
import type { MarketplaceProfile } from '../../models/marketplace-read.models';
import { presentVintedCloudStatus } from '../../models/marketplace-presentation';
import { vintedRatingScore } from '../../models/vinted-rating';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedWalletBalanceStore } from '../../services/vinted-wallet-balance.store';
import { VintedProfileEditorComponent } from '../vinted-profile-editor/vinted-profile-editor.component';

@Component({
  selector: 'app-vinted-account-header',
  imports: [
    CurrencyPipe,
    DecimalPipe,
    ButtonComponent,
    CardComponent,
    ProductThumbnailComponent,
    VintedProfileEditorComponent,
    LucideDynamicIcon,
  ],
  providers: [VintedWalletBalanceStore],
  templateUrl: './vinted-account-header.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedAccountHeaderComponent {
  readonly account = input.required<MarketplaceConnection>();
  readonly profile = input.required<MarketplaceProfile | null>();
  readonly displayName = computed(
    () =>
      this.profile()?.displayName ||
      this.account().displayName ||
      this.profile()?.username ||
      'Vinted-Konto',
  );
  readonly initials = computed(() =>
    this.displayName()
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toLocaleUpperCase('de-DE'),
  );
  readonly status = input<{ label: string; tone: BadgeTone } | null>(null);
  readonly connectionStatus = computed(
    () =>
      this.status() ??
      presentVintedCloudStatus(this.account().status, null, this.account().accountBanned),
  );
  private readonly store = inject(MarketplaceAccountStore);
  private readonly wallets = inject(VintedWalletBalanceStore);
  readonly wallet = computed(() => this.wallets.balanceFor(this.account().connectionId));
  readonly canPayout = computed(() => this.wallets.canPayout(this.account().connectionId));
  readonly rating = computed(() => vintedRatingScore(this.profile()?.feedbackReputation));
  readonly editable = computed(
    () =>
      this.store.canManage() &&
      !!this.profile() &&
      this.account().status === 'connected' &&
      !this.account().accountBanned &&
      this.account().executionMode === 'cloud',
  );
  readonly editor = viewChild(VintedProfileEditorComponent);
  readonly profileUrl = computed(() => {
    const id = this.account().externalAccountId;
    return id && /^\d+$/.test(id) ? 'https://www.vinted.de/member/' + id : null;
  });
  readonly icons = {
    camera: LucideCamera,
    clock: LucideClock,
    cloud: LucideCloud,
    external: LucideExternalLink,
    local: LucideLaptop,
    pin: LucideMapPin,
    star: LucideStar,
    wallet: LucideWallet,
  };
}
