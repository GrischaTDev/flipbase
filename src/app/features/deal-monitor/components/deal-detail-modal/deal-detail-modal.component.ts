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
import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideClock,
  LucideDynamicIcon,
  LucideEye,
  LucideExternalLink,
  LucideHeart,
  LucideRuler,
  LucideSparkles,
  LucideTag,
} from '@lucide/angular';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { VintedBuyerContactComponent } from '../../../marketplaces/vinted/accounts/components/vinted-buyer-contact/vinted-buyer-contact.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { VintedBuyerDialogComponent } from '../../../marketplaces/vinted/accounts/components/vinted-buyer-dialog/vinted-buyer-dialog.component';
import { VintedRatingComponent } from '../../../marketplaces/vinted/accounts/components/vinted-rating/vinted-rating.component';
import {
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
  readonly checkoutItemId = computed(() =>
    this.initialAction() === 'buy' &&
    !this.item().is_hidden &&
    this.buyer.selected()?.executionMode === 'cloud'
      ? this.itemId()
      : null,
  );
  private readonly request = computed(() => {
    // Die Kasse nutzt das Kontoprofil selbst. Keine zweite Sitzung für eine Vorschau öffnen.
    if (this.checkoutItemId()) return undefined;
    const account = this.buyer.selected();
    const itemId = this.itemId();
    return account?.executionMode === 'cloud' && itemId ? { account, itemId } : undefined;
  });
  readonly details = resource({
    params: this.request,
    loader: ({ params, abortSignal }) =>
      this.api.readItem(params.account, params.itemId, abortSignal),
  });
  readonly detail = computed(() => (this.details.hasValue() ? this.details.value() : null));
  readonly issue = computed(() => {
    const error = this.details.error();
    return error instanceof Error ? error.message : 'Das Inserat konnte nicht geladen werden.';
  });
  readonly price = computed(() => {
    const detail = this.detail();
    return detail ? detail.priceCents / 100 : this.item().item_price;
  });
  readonly currency = computed(() => this.detail()?.currency ?? this.item().currency);
  readonly hasOriginalPrice = computed(
    () => this.price() === this.item().item_price && this.currency() === this.item().currency,
  );
  readonly canBuy = computed(
    () =>
      !!this.request() &&
      !!this.detail()?.available &&
      !this.details.isLoading() &&
      !this.item().is_hidden,
  );
  readonly canContact = computed(() => {
    const listing = this.detail();
    return (
      this.canBuy() &&
      !!listing?.sellerId &&
      listing.sellerId !== this.buyer.selected()?.externalAccountId &&
      listing.currency === 'EUR' &&
      !listing.rateLimited
    );
  });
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
  readonly action = linkedSignal({
    source: this.detail,
    computation: (): 'offer' | 'message' | 'buy' | null =>
      this.initialAction() === 'offer' && this.canOffer() ? 'offer' : null,
  });
  readonly activeImageIndex = linkedSignal({ source: this.detail, computation: () => 0 });
  private readonly failedImages = signal<ReadonlySet<string>>(new Set());

  readonly validImages = computed(() => {
    const images = this.detail()?.images;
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
    const listing = this.detail();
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
