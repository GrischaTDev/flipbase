import { vintedAccountInitials } from '../../models/vinted-account-labels';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  linkedSignal,
  signal,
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
  LucideLock,
  LucideMapPin,
  LucideStar,
  LucideWallet,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { type BadgeTone } from '../../../../../../shared/components/badge/badge.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { MarketplaceProfile } from '../../../../shared/models/marketplace-read.models';
import { presentVintedCloudStatus } from '../../models/marketplace-presentation';
import { vintedRatingScore } from '../../models/vinted-rating';
import { VintedWalletBalanceStore } from '../../services/vinted-wallet-balance.store';
import { VintedProfileEditorComponent } from '../vinted-profile-editor/vinted-profile-editor.component';
import { VintedAccountPhoneStore } from '../../services/vinted-account-phone.store';
import { VintedAccountPhoneComponent } from '../vinted-account-phone/vinted-account-phone.component';

@Component({
  selector: 'app-vinted-account-header',
  imports: [
    VintedAccountPhoneComponent,
    CurrencyPipe,
    DecimalPipe,
    ButtonComponent,
    CardComponent,
    ProductThumbnailComponent,
    VintedProfileEditorComponent,
    LucideDynamicIcon,
  ],
  providers: [VintedWalletBalanceStore, VintedAccountPhoneStore],
  templateUrl: './vinted-account-header.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedAccountHeaderComponent {
  readonly account = input.required<MarketplaceConnection>();
  readonly canManageAccount = input.required<boolean>();
  readonly profile = input.required<MarketplaceProfile | null>();
  readonly displayName = computed(
    () =>
      this.profile()?.displayName ||
      this.account().displayName ||
      this.profile()?.username ||
      'Vinted-Konto',
  );
  readonly bio = computed(() => this.profile()?.bio?.trim() || '');
  readonly bioExpanded = linkedSignal({
    source: () => ({ description: this.bio(), connectionId: this.account().connectionId }),
    computation: () => false,
  });
  readonly bioOverflows = signal(false);
  private readonly bioText = viewChild<ElementRef<HTMLElement>>('bioText');

  constructor() {
    afterRenderEffect((onCleanup) => {
      const element = this.bioText()?.nativeElement;
      this.bio();
      if (!element || this.bioExpanded()) return;
      const measure = () => this.bioOverflows.set(element.scrollHeight > element.clientHeight + 1);
      measure();
      if (typeof ResizeObserver !== 'function') return;
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });
  }

  readonly initials = computed(() => vintedAccountInitials(this.displayName()));
  readonly status = input<{ label: string; tone: BadgeTone } | null>(null);
  readonly connectionStatus = computed(
    () =>
      this.status() ??
      presentVintedCloudStatus(
        this.account().status,
        null,
        this.account().accountBanned,
        this.account().accountBanUntil,
      ),
  );
  private readonly wallets = inject(VintedWalletBalanceStore);
  readonly wallet = computed(() => this.wallets.balanceFor(this.account().connectionId));
  readonly canPayout = computed(
    () => this.canManageAccount() && this.wallets.canPayout(this.account().connectionId),
  );
  readonly rating = computed(() => vintedRatingScore(this.profile()?.feedbackReputation));
  readonly editable = computed(
    () =>
      this.canManageAccount() &&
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
  readonly lockIcon = LucideLock;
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
