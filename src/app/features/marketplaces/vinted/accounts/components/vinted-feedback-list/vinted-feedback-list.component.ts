import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { vintedRatingScore } from '../../models/vinted-rating';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  LucideBot,
  LucideDynamicIcon,
  LucideMessageSquare,
  LucideStar,
  LucideUser,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { SummaryMetricComponent } from '../../../../../../shared/components/summary-metric/summary-metric.component';
import type {
  MarketplaceFeedback,
  MarketplaceProfile,
} from '../../../../shared/models/marketplace-read.models';

export type FeedbackFilter = 'all' | 'member' | 'automatic';

@Component({
  selector: 'app-vinted-feedback-list',
  imports: [
    DatePipe,
    ButtonComponent,
    SummaryMetricComponent,
    BadgeComponent,
    CardComponent,
    ProductThumbnailComponent,
    LucideDynamicIcon,
  ],
  templateUrl: './vinted-feedback-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block min-w-0' },
})
export class VintedFeedbackListComponent {
  readonly reputationLabel = computed(
    () =>
      this.reputationScore()?.toLocaleString('de-DE', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }) ?? '—',
  );
  readonly profile = input<MarketplaceProfile | null>(null);
  readonly isConnected = input<boolean>(false);

  readonly filters = [
    { value: 'all', label: 'Alle' },
    { value: 'member', label: 'Von Mitgliedern' },
    { value: 'automatic', label: 'Automatisch' },
  ] as const;
  readonly targetFeedbackId = input<string | null>();
  readonly activeFilter = linkedSignal({
    source: this.targetFeedbackId,
    computation: (): FeedbackFilter => 'all',
  });
  readonly highlightedId = signal<string | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    let focusedId: string | null = null;
    afterRenderEffect((onCleanup) => {
      const id = this.targetFeedbackId();
      if (!id) {
        focusedId = null;
        return;
      }
      if (focusedId === id) return;
      this.filteredFeedbacks();
      const article = [
        ...this.host.nativeElement.querySelectorAll<HTMLElement>('[data-feedback-id]'),
      ].find((node) => node.dataset['feedbackId'] === id);
      if (!article) {
        // Ältere Bewertungen können im aktuellen Profil fehlen.
        this.host.nativeElement.closest<HTMLElement>('[id^="reviews"]')?.focus();
        return;
      }
      focusedId = id;
      article.focus({ preventScroll: true });
      article.scrollIntoView?.({ block: 'center' });
      this.highlightedId.set(id);
      const timer = setTimeout(() => this.highlightedId.set(null), 2500);
      onCleanup(() => {
        clearTimeout(timer);
        this.highlightedId.set(null);
      });
    });
  }

  readonly starIcon = LucideStar;
  readonly userIcon = LucideUser;
  readonly botIcon = LucideBot;
  readonly messageIcon = LucideMessageSquare;
  readonly stars = [1, 2, 3, 4, 5];

  readonly feedbacks = computed<readonly MarketplaceFeedback[]>(() => {
    return this.profile()?.feedbacks ?? [];
  });

  readonly totalFeedbacksCount = computed(() => {
    return this.profile()?.feedbackCount ?? this.feedbacks().length;
  });

  readonly memberFeedbacks = computed(() => {
    return this.feedbacks().filter((entry) => entry.isAutomatic === false);
  });

  readonly automaticFeedbacks = computed(() => {
    return this.feedbacks().filter((entry) => entry.isAutomatic === true);
  });

  readonly memberCount = computed(() => {
    return this.memberFeedbacks().length;
  });

  readonly automaticCount = computed(() => {
    return this.automaticFeedbacks().length;
  });

  readonly reputationScore = computed(() => vintedRatingScore(this.profile()?.feedbackReputation));
  readonly filteredFeedbacks = computed(() => {
    const filter = this.activeFilter();
    if (filter === 'member') return this.memberFeedbacks();
    if (filter === 'automatic') return this.automaticFeedbacks();
    return this.feedbacks();
  });

  setFilter(filter: FeedbackFilter): void {
    this.activeFilter.set(filter);
  }
}
