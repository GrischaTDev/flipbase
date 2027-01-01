import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from '@angular/core';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideClock,
  LucideDynamicIcon,
  LucideEye,
  LucideExternalLink,
  LucideHeart,
  LucideShoppingCart,
  LucideRuler,
  LucideSparkles,
  LucideTag,
} from '@lucide/angular';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { VintedBuyerContactComponent } from '../../../marketplaces/vinted/accounts/components/vinted-buyer-contact/vinted-buyer-contact.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { VintedBuyerDialogComponent } from '../../../marketplaces/vinted/accounts/components/vinted-buyer-dialog/vinted-buyer-dialog.component';
import { VintedRatingComponent } from '../../../marketplaces/vinted/accounts/components/vinted-rating/vinted-rating.component';
import {
  type VintedBuyerItem,
  VintedBuyerRateLimitError,
  VintedBuyerService,
} from '../../../marketplaces/vinted/accounts/services/vinted-buyer.service';
import { favoriteIdentity } from '../../models/account-favorites';
import { DealBuyerSelection } from '../../services/deal-buyer-selection';
import {
  DealSelection,
  FeedItem,
  safeVintedImage,
  safeVintedLink,
} from '../../models/deal-monitor.model';
import { DealFavoritesService } from '../../services/deal-favorites.service';
import { FeedClockService } from '../../services/feed-clock.service';
import { discoveryDate } from '../../utils/discovery-date';

@Component({
  selector: 'app-deal-detail-modal',
  imports: [
    ModalShellComponent,
    LoadingIndicatorComponent,
    NgTemplateOutlet,
    BadgeComponent,
    ButtonComponent,
    CustomSelectComponent,
    VintedBuyerContactComponent,
    ProductThumbnailComponent,
    VintedBuyerDialogComponent,
    VintedRatingComponent,
    LucideDynamicIcon,
    CurrencyPipe,
    DatePipe,
  ],
  templateUrl: './deal-detail-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DealDetailModalComponent {
  readonly item = input.required<FeedItem>();
  readonly initialAction = input<DealSelection['action']>(null);
  readonly closed = output<void>();

  readonly favoritesService = inject(DealFavoritesService);
  readonly buyer = inject(DealBuyerSelection);
  readonly accountOptions = computed(() =>
    this.buyer.options().map(({ label, value }) => ({ label, value })),
  );
  private readonly api = inject(VintedBuyerService);
  readonly itemId = computed(() => favoriteIdentity(this.item()));
  readonly choosing = computed(() => this.initialAction() === 'buy');
  private readonly request = computed(
    () => {
      const account = this.buyer.selected();
      const itemId = this.itemId();
      return account?.executionMode === 'cloud' && itemId ? { account, itemId } : undefined;
    },
    {
      equal: (a, b) =>
        a?.itemId === b?.itemId &&
        a?.account.workspaceId === b?.account.workspaceId &&
        a?.account.connectionId === b?.account.connectionId &&
        a?.account.externalAccountId === b?.account.externalAccountId,
    },
  );
  readonly details = resource({
    params: this.request,
    loader: ({ params, abortSignal }) =>
      this.api.readItem(params.account, params.itemId, abortSignal),
  });
  readonly detail = computed(() => (this.details.hasValue() ? this.details.value() : null));
  // Beim Kontowechsel bleiben nur die öffentlichen Daten desselben Inserats sichtbar.
  readonly displayItem = linkedSignal<string | null, VintedBuyerItem | null>({
    source: () =>
      this.request() ? JSON.stringify([this.buyer.selectionKey(), this.itemId()]) : null,
    computation: (key, previous) => {
      const current = this.detail();
      if (current) return current;
      if (!key || key !== previous?.source || !previous.value || !this.details.isLoading())
        return null;
      return {
        ...previous.value,
        available: false,
        options: null,
        rateLimited: false,
        retryAt: null,
        shippingLabel: null,
      };
    },
  });
  readonly loading = computed(
    () => !this.displayItem() && (this.buyer.accounts.isLoading() || this.details.isLoading()),
  );
  readonly issue = computed(() => {
    const error = this.details.error();
    return error instanceof Error ? error.message : 'Das Inserat konnte nicht geladen werden.';
  });
  readonly price = computed(() => {
    const detail = this.displayItem();
    return detail ? detail.priceCents / 100 : this.item().item_price;
  });
  readonly currency = computed(() => this.displayItem()?.currency ?? this.item().currency);
  readonly hasOriginalPrice = computed(
    () => this.price() === this.item().item_price && this.currency() === this.item().currency,
  );
  readonly canBuy = computed(
    () =>
      !!this.request() &&
      !!this.detail()?.available &&
      !!this.detail()?.sellerId &&
      this.detail()?.sellerId !== this.buyer.selected()?.externalAccountId &&
      this.currency() === 'EUR' &&
      !this.buyer.accounts.isLoading() &&
      !this.details.isLoading() &&
      !this.item().is_hidden,
  );
  readonly canContact = computed(() => this.canBuy() && !this.detail()?.rateLimited);
  readonly canOffer = computed(() => this.canContact() && !!this.detail()?.options?.remaining);
  readonly originalTotalCents = computed(() =>
    this.hasOriginalPrice() ? Math.round(this.item().total_price * 100) : null,
  );
  readonly canRetry = computed(() => {
    const error = this.details.error();
    const retryAt =
      error instanceof VintedBuyerRateLimitError ? error.retryAt : this.detail()?.retryAt;
    return !retryAt || this.clock.now().getTime() >= Date.parse(retryAt);
  });
  readonly action = linkedSignal<string | null, 'offer' | 'message' | 'buy' | null>({
    source: () => {
      const account = this.buyer.selected();
      const item = this.detail();
      return account && item
        ? JSON.stringify([
            account.workspaceId,
            account.connectionId,
            account.externalAccountId,
            item.itemId,
            item.sellerId,
          ])
        : null;
    },
    computation: (identity, previous) => {
      if (identity && identity === previous?.source) return previous.value;
      return this.initialAction() === 'offer' && this.canOffer() ? 'offer' : null;
    },
  });
  readonly activeImageIndex = linkedSignal({ source: this.itemId, computation: () => 0 });
  private readonly failedImages = signal<ReadonlySet<string>>(new Set());

  readonly validImages = computed(() => {
    const images = this.displayItem()?.images;
    const urls = images?.length ? images : this.item().image_urls;
    return [...new Set(urls.map(safeVintedImage))].filter(
      (url): url is string => url !== null && !this.failedImages().has(url),
    );
  });

  readonly activeImage = computed(() => {
    const images = this.validImages();
    if (images.length === 0) return null;
    const index = this.activeImageIndex();
    return images[index] ?? images[0] ?? null;
  });

  readonly isFavorite = computed(() => this.favoritesService.isFavorite(this.item()));
  private readonly clock = inject(FeedClockService);
  readonly publicationLabel = computed(() => {
    const listing = this.displayItem();
    return listing?.publishedAt
      ? discoveryDate(listing.publishedAt, this.clock.now())
      : listing?.publicationAgeLabel;
  });
  readonly link = computed(() => safeVintedLink(this.item().url));

  readonly icons = {
    brand: LucideTag,
    condition: LucideSparkles,
    size: LucideRuler,
    published: LucideClock,
    external: LucideExternalLink,
    heart: LucideHeart,
    eye: LucideEye,
    cart: LucideShoppingCart,
    prev: LucideChevronLeft,
    next: LucideChevronRight,
  };

  constructor() {
    effect(() => {
      const item = this.detail();
      const options = item?.options;
      if (item?.rateLimited || this.details.error() instanceof VintedBuyerRateLimitError)
        this.buyer.offerStatus.set({ text: 'Pause', tone: 'caution' });
      else if (options)
        this.buyer.offerStatus.set({
          text: options.remaining + '/' + options.limit,
          tone: options.remaining ? 'neutral' : 'critical',
        });
      else this.buyer.offerStatus.set(undefined);
    });
  }

  openBuyer(mode: 'buy' | 'offer' | 'message'): void {
    if (
      this.action() ||
      !this.canBuy() ||
      (mode === 'offer' && !this.canOffer()) ||
      (mode === 'message' && !this.canContact())
    )
      return;
    this.action.set(mode);
  }

  sent(): void {
    this.buyer.offerStatus.set(undefined);
    this.closed.emit();
  }

  imageFailed(url: string): void {
    this.failedImages.update((failed) => new Set([...failed, url]));
  }

  selectImage(index: number): void {
    this.activeImageIndex.set(index);
  }

  prevImage(): void {
    const total = this.validImages().length;
    if (total <= 1) return;
    this.activeImageIndex.update((current) => (current - 1 + total) % total);
  }

  nextImage(): void {
    const total = this.validImages().length;
    if (total <= 1) return;
    this.activeImageIndex.update((current) => (current + 1) % total);
  }

  toggleFavorite(): void {
    void this.favoritesService.toggle(this.item());
  }
}
