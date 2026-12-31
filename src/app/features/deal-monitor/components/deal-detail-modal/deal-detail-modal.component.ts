import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
  viewChild,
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
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { VintedBuyerDialogComponent } from '../../../marketplaces/vinted/accounts/components/vinted-buyer-dialog/vinted-buyer-dialog.component';
import { VintedRatingComponent } from '../../../marketplaces/vinted/accounts/components/vinted-rating/vinted-rating.component';
import {
  VintedBuyerRateLimitError,
  VintedBuyerService,
} from '../../../marketplaces/vinted/accounts/services/vinted-buyer.service';
import { favoriteIdentity } from '../../models/account-favorites';
import { DealBuyerSelection } from '../../services/deal-buyer-selection';
import { FeedItem, safeVintedImage, safeVintedLink } from '../../models/deal-monitor.model';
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
    NumberInputComponent,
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
  readonly closed = output<void>();

  readonly favoritesService = inject(DealFavoritesService);
  readonly buyer = inject(DealBuyerSelection);
  private readonly api = inject(VintedBuyerService);
  readonly itemId = computed(() => favoriteIdentity(this.item()));
  private readonly request = computed(() => {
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
  readonly canOffer = computed(
    () => this.canBuy() && !this.detail()?.rateLimited && this.detail()?.options?.remaining !== 0,
  );
  readonly canRetry = computed(() => {
    const error = this.details.error();
    const retryAt =
      error instanceof VintedBuyerRateLimitError ? error.retryAt : this.detail()?.retryAt;
    return !retryAt || this.clock.now().getTime() >= Date.parse(retryAt);
  });
  readonly negotiating = linkedSignal({ source: this.detail, computation: () => false });
  readonly offerPrice = linkedSignal({
    source: this.negotiating,
    computation: (): number | null => null,
  });
  private readonly priceField = viewChild(NumberInputComponent, { read: ElementRef<HTMLElement> });
  readonly customPrice = computed(
    () =>
      !this.detail()?.options?.suggestions.some(
        (suggestion) => suggestion.priceCents / 100 === this.offerPrice(),
      ),
  );
  readonly offerError = computed(() => {
    const amount = this.offerPrice();
    const options = this.detail()?.options;
    if (amount === null || !options) return null;
    const cents = Math.round(amount * 100);
    if (!Number.isSafeInteger(cents) || amount !== cents / 100)
      return 'Gib höchstens zwei Nachkommastellen ein.';
    const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: this.currency() });
    if (cents < options.minCents) return 'Mindestens ' + money.format(options.minCents / 100);
    if (cents > options.maxCents) return 'Höchstens ' + money.format(options.maxCents / 100);
    return null;
  });
  readonly offerTotal = computed(() => {
    const price = this.offerPrice();
    if (price === null || this.offerError() || !this.detail()?.options) return null;
    const cents = Math.round(price * 100);
    if (
      this.hasOriginalPrice() &&
      price === this.item().item_price &&
      this.item().total_price > price
    ) {
      const totalCents = Math.round(this.item().total_price * 100);
      return { feeCents: totalCents - cents, totalCents, estimated: false };
    }
    // Vinted DE nennt 5 % + 0,70 € als Regelfall. Der endgültige Käuferschutz kann abweichen.
    if (this.currency() !== 'EUR') return null;
    const feeCents = 70 + Math.round(cents / 20);
    return { feeCents, totalCents: cents + feeCents, estimated: true };
  });
  readonly handoff = linkedSignal({
    source: this.request,
    computation: (): {
      mode: 'buy' | 'offer';
      priceCents: number | null;
      originalPriceCents: number;
    } | null => null,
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

  enterCustomPrice(): void {
    this.offerPrice.set(null);
    this.priceField()?.nativeElement.querySelector('input')?.focus();
  }

  openBuyer(mode: 'buy' | 'offer'): void {
    const listing = this.detail();
    if (!listing || this.handoff() || !this.canBuy()) return;
    let priceCents: number | null = null;
    if (mode === 'offer') {
      if (!this.canOffer()) return;
      if (listing.options) {
        if (!this.negotiating()) {
          this.negotiating.set(true);
          return;
        }
        const price = this.offerPrice();
        if (price === null || this.offerError()) return;
        priceCents = Math.round(price * 100);
      }
    }
    this.buyer.offerStatus.set(undefined);
    this.handoff.set({ mode, priceCents, originalPriceCents: listing.priceCents });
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
