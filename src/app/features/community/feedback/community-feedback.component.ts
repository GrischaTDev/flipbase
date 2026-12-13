import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from '@angular/core';
import { LucideChevronLeft, LucideChevronRight } from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import type { FeedbackPost } from '../community-contracts';
import { CommunityList } from '../community-list';
import { CreateFeedbackDialogComponent } from './create-feedback-dialog.component';
import { FeedbackPostDialogComponent } from './feedback-post-dialog.component';
import { FeedbackVoteComponent } from './feedback-vote.component';
import { feedbackKinds, feedbackLabel, feedbackTones } from './feedback-status';

@Component({
  selector: 'app-community-feedback',
  host: {
    class:
      'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-fb-border-subtle bg-fb-surface text-[13px] text-fb-text-primary shadow-xs',
  },
  imports: [
    BadgeComponent,
    ButtonComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    CreateFeedbackDialogComponent,
    FeedbackPostDialogComponent,
    FeedbackVoteComponent,
  ],
  templateUrl: './community-feedback.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityFeedbackComponent {
  readonly admin = input(false);
  readonly create = input(0);
  readonly target = input('');
  protected readonly previous = LucideChevronLeft;
  protected readonly next = LucideChevronRight;
  protected readonly sorts = [
    { value: 'votes', label: 'Meiste Stimmen' },
    { value: 'new', label: 'Neueste zuerst' },
  ];
  protected readonly kinds = computed(() => [
    { value: 'all', label: 'Alle Beiträge' },
    { value: 'idea', label: 'Ideen' },
    { value: 'bug', label: 'Bugs' },
    ...(this.admin()
      ? [
          { value: 'reported', label: 'Gemeldet' },
          { value: 'hidden', label: 'Ausgeblendet' },
        ]
      : []),
  ]);
  protected readonly titles = feedbackKinds;
  protected readonly label = feedbackLabel;
  protected readonly tones = feedbackTones;
  protected readonly query = signal('');
  protected readonly kind = signal('all');
  protected readonly sort = signal('votes');
  protected readonly list = new CommunityList<FeedbackPost>(
    'feedback_list',
    computed(() => ({
      admin: this.admin(),
      query: this.query().trim(),
      kind: this.kind(),
      sort: this.sort(),
    })),
  );
  protected readonly selected = signal<number | null>(null);
  protected readonly creating = signal(false);

  constructor() {
    effect(() => {
      const target = Number(this.target());
      this.selected.set(Number.isSafeInteger(target) && target > 0 ? target : null);
    });
    effect(() => {
      if (this.create() > 0 && !this.admin()) this.creating.set(true);
    });
  }
  protected created(id: number) {
    this.creating.set(false);
    this.query.set('');
    this.kind.set('all');
    this.sort.set('new');
    this.list.offset.set(0);
    this.selected.set(id);
    this.list.refresh();
  }
  protected updated(post: FeedbackPost) {
    this.list.page.update((page) => ({
      ...page,
      items: page.items.map((entry) => (entry.id === post.id ? post : entry)),
    }));
    this.list.refresh();
  }
}
