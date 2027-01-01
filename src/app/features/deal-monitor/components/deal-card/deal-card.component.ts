import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  LucideExternalLink,
  LucideHandshake,
  LucideHeart,
  LucideShoppingCart,
} from '@lucide/angular';
import { isImagePreloaded } from '../../../../core/utils/preload-image';
import { CardComponent } from '../../../../shared/components/card/card.component';
import {
  BadgeComponent,
  type BadgeTone,
} from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import {
  FRESH_ARTICLE_MS,
  DealSelection,
  FeedItem,
  safeVintedImage,
  safeVintedLink,
} from '../../models/deal-monitor.model';
import { DealFavoritesService } from '../../services/deal-favorites.service';
import { FeedClockService } from '../../services/feed-clock.service';
import { discoveryAge } from '../../utils/discovery-date';
import type { FeedCardStyle } from '../../utils/feed-view';

@Component({
  selector: 'app-deal-card',
  imports: [CardComponent, BadgeComponent, ButtonComponent, CurrencyPipe, DatePipe],
  templateUrl: './deal-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-w-0' },
})
export class DealCardComponent {
  readonly item = input.required<FeedItem>();
  readonly cardStyle = input<FeedCardStyle>('photo');
  readonly inspect = output<DealSelection>();
  protected readonly isPreloaded = isImagePreloaded;

  readonly favoritesService = inject(DealFavoritesService);
  private readonly failedImages = signal<ReadonlySet<string>>(new Set());

  readonly isFavorite = computed(() => this.favoritesService.isFavorite(this.item()));

  readonly images = computed(() =>
    [...new Set(this.item().image_urls.map(safeVintedImage))].filter(
      (url): url is string => url !== null && !this.failedImages().has(url),
    ),
  );
  readonly icons = {
    cart: LucideShoppingCart,
    offer: LucideHandshake,
    external: LucideExternalLink,
    heart: LucideHeart,
  };
  private readonly clock = inject(FeedClockService);
  readonly discoveredLabel = computed(() =>
    discoveryAge(this.item().first_seen_at, this.clock.now()),
  );
  readonly isFresh = computed(() => {
    const discoveredAt = Date.parse(this.item().first_seen_at);
    return (
      !Number.isNaN(discoveredAt) && this.clock.now().getTime() - discoveredAt < FRESH_ARTICLE_MS
    );
  });
  readonly showTotalPrice = computed(() => {
    const { item_price: itemPrice, total_price: totalPrice } = this.item();
    return Number.isFinite(totalPrice) && totalPrice > itemPrice;
  });
  readonly sizeLabel = computed(() => {
    const raw = this.item().size?.trim();
    if (!raw || /^[-–—]+$/.test(raw)) return null;
    const normalized = raw.replace(/,/g, '').replace(/\s+/g, ' ').toLowerCase();
    if (
      normalized === 'neu mit etikett' ||
      normalized === 'neu ohne etikett' ||
      normalized === 'sehr gut' ||
      normalized === 'gut' ||
      normalized === 'zufriedenstellend'
    ) {
      return null;
    }
    if (/^one\s*size$/i.test(raw) || /^einheitsgr/i.test(raw) || /^gr\./i.test(raw)) return raw;
    return `Gr. ${raw}`;
  });
  readonly conditionTone = computed<BadgeTone>(() => {
    const cond = (this.item().condition ?? '').trim().toLowerCase();
    if (cond.startsWith('neu')) return 'success';
    if (cond.startsWith('sehr gut')) return 'info';
    if (cond.startsWith('gut')) return 'caution';
    if (cond.startsWith('zufriedenstellend')) return 'critical';
    return 'neutral';
  });
  readonly link = computed(() => safeVintedLink(this.item().url));

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined' || !host.closest('app-deal-feed-search'))
        return;
      const start = Date.parse(this.item().first_seen_at) - performance.timeOrigin;
      if (!Number.isFinite(start) || start < 0 || performance.now() - start > FRESH_ARTICLE_MS)
        return;
      // Nur beim Einblenden sichtbare Karten messen, keine spätere Scrollzeit oder Artikeldaten.
      const observer = new IntersectionObserver(([entry]) => {
        observer.disconnect();
        if (!entry?.isIntersecting || host.ownerDocument.hidden || entry.time < start) return;
        const name = 'flipbase.feed.first_seen_to_visible';
        if (performance.getEntriesByName(name).length >= 100) performance.clearMeasures(name);
        performance.measure(name, { start, end: entry.time });
      });
      observer.observe(host);
      destroy.onDestroy(() => observer.disconnect());
    });
  }

  imageFailed(url: string): void {
    this.failedImages.update((failed) => new Set([...failed, url]));
  }

  toggleFavorite(event?: Event): void {
    event?.stopPropagation();
    void this.favoritesService.toggle(this.item());
  }

  openDetail(event?: Event, action: DealSelection['action'] = null): void {
    event?.stopPropagation();
    this.inspect.emit({ item: this.item(), action });
  }
}
