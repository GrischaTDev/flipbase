import { PageLayoutService } from '../../../core/services/page-layout.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  LucideBug,
  LucideChevronLeft,
  LucideChevronRight,
  LucideClock,
  LucideDynamicIcon,
  LucideLightbulb,
} from '@lucide/angular';
import { SegmentedChoiceComponent } from '../../../shared/components/segmented-choice/segmented-choice.component';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import type { FeedbackPost, FeedbackStatus } from '../community-contracts';
import { CommunityList } from '../community-list';
import { CreateFeedbackDialogComponent } from './create-feedback-dialog.component';
import { FeedbackAvatarComponent } from './feedback-avatar.component';
import { FeedbackPostDialogComponent } from './feedback-post-dialog.component';
import { feedbackDots, feedbackKinds, feedbackLabel, feedbackStatuses } from './feedback-status';
import { FeedbackTimePipe } from './feedback-time.pipe';
import { FeedbackVoteComponent } from './feedback-vote.component';

type FeedbackTab = 'all' | 'idea' | 'bug' | 'mine';

@Component({
  selector: 'app-community-feedback',
  host: {
    class: 'flex min-h-0 min-w-0 flex-1 flex-col text-body text-fb-text-primary',
  },
  imports: [
    BadgeComponent,
    SegmentedChoiceComponent,
    ButtonComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    LucideDynamicIcon,
    CreateFeedbackDialogComponent,
    FeedbackAvatarComponent,
    FeedbackPostDialogComponent,
    FeedbackTimePipe,
    FeedbackVoteComponent,
  ],
  templateUrl: './community-feedback.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityFeedbackComponent {
  protected readonly newDesign = inject(PageLayoutService).newDesign;
  readonly create = input(0);
  readonly target = input('');
  /** Teamkonten können einen geöffneten Beitrag direkt im Support-Arbeitsplatz bearbeiten. */
  readonly staff = input(false);
  protected readonly previous = LucideChevronLeft;
  protected readonly next = LucideChevronRight;
  protected readonly bugIcon = LucideBug;
  protected readonly ideaIcon = LucideLightbulb;
  protected readonly clockIcon = LucideClock;
  protected readonly sorts = [
    { value: 'votes', label: 'Meiste Stimmen' },
    { value: 'new', label: 'Neueste zuerst' },
  ];
  protected readonly tabs: SelectOption<FeedbackTab>[] = [
    { value: 'all', label: 'Alle Beiträge' },
    { value: 'idea', label: 'Ideen' },
    { value: 'bug', label: 'Bugs' },
    { value: 'mine', label: 'Von mir' },
  ];
  protected readonly statusOptions: SelectOption<FeedbackStatus | 'all'>[] = [
    { value: 'all', label: 'Alle Status' },
    ...feedbackStatuses.map((value) => ({ value, label: feedbackLabel(value, null) })),
  ];
  protected readonly titles = feedbackKinds;
  protected readonly label = feedbackLabel;
  protected readonly dots = feedbackDots;
  protected readonly query = signal('');
  protected readonly kind = signal<FeedbackTab>('all');
  protected readonly status = signal<FeedbackStatus | 'all'>('all');
  protected readonly sort = signal('votes');
  protected readonly list = new CommunityList<FeedbackPost>(
    'feedback_list',
    computed(() => ({
      admin: false,
      query: this.query().trim(),
      kind: this.kind(),
      status: this.status(),
      sort: this.sort(),
    })),
  );
  protected readonly filtered = computed(
    () => this.kind() !== 'all' || this.status() !== 'all' || !!this.query(),
  );
  protected readonly selected = signal<number | null>(null);
  protected readonly creating = signal(false);

  constructor() {
    effect(() => {
      const target = Number(this.target());
      this.selected.set(Number.isSafeInteger(target) && target > 0 ? target : null);
    });
    effect(() => {
      if (this.create() > 0) this.creating.set(true);
    });
  }
  protected created(id: number) {
    this.creating.set(false);
    this.query.set('');
    this.kind.set('all');
    this.status.set('all');
    this.sort.set('new');
    this.list.offset.set(0);
    this.selected.set(id);
    this.list.refresh();
  }
  protected updated(post: FeedbackPost) {
    this.list.page.update((page) => ({
      ...page,
      items: page.items.map((entry) => (entry.id === post.id ? { ...entry, ...post } : entry)),
    }));
    this.list.refresh();
  }
}
