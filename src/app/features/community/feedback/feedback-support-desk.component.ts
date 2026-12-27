import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideChevronUp,
  LucideDynamicIcon,
} from '@lucide/angular';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { CommunityApiService } from '../community-api.service';
import type {
  FeedbackDeskCounts,
  FeedbackDeskView,
  FeedbackPost,
  FeedbackStatus,
} from '../community-contracts';
import { CommunityList } from '../community-list';
import { FEEDBACK_DESK_START_FILTER, communityReadKey } from '../community-page-reads';
import { FeedbackAvatarComponent } from './feedback-avatar.component';
import { FeedbackDeskDetailComponent } from './feedback-desk-detail.component';
import { feedbackDots, feedbackKinds, feedbackLabel, feedbackStatuses } from './feedback-status';
import { FeedbackTimePipe } from './feedback-time.pipe';

interface DeskView {
  value: FeedbackDeskView;
  label: string;
  dot: string;
}

const groups: { label: string; views: DeskView[] }[] = [
  {
    label: 'Für mich',
    views: [
      { value: 'active', label: 'Alle aktiven', dot: 'bg-fb-text-primary' },
      { value: 'unseen', label: 'Neu für mich', dot: 'bg-fb-primary' },
      { value: 'mine', label: 'Mir zugewiesen', dot: 'bg-fb-brand' },
      { value: 'unassigned', label: 'Ohne Zuständigkeit', dot: 'bg-fb-text-muted' },
    ],
  },
  {
    label: 'Nach Status',
    views: feedbackStatuses.map((value) => ({
      value,
      label: feedbackLabel(value, null),
      dot: feedbackDots[value],
    })),
  },
  {
    label: 'Moderation',
    views: [
      { value: 'reported', label: 'Gemeldet', dot: 'bg-fb-critical' },
      { value: 'hidden', label: 'Ausgeblendet', dot: 'bg-fb-text-muted' },
    ],
  },
];

/** Arbeitsplatz für Bugs und Ideen in der Administration. */
@Component({
  selector: 'app-feedback-support-desk',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    LucideDynamicIcon,
    FeedbackAvatarComponent,
    FeedbackDeskDetailComponent,
    FeedbackTimePipe,
  ],
  templateUrl: './feedback-support-desk.component.html',
  host: { class: 'flex min-h-0 min-w-0 flex-1 text-body text-fb-text-primary' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeedbackSupportDeskComponent {
  private readonly api = inject(CommunityApiService);
  private readonly prepared = inject(PreparedReadService);
  readonly target = input('');
  protected readonly groups = groups;
  protected readonly previous = LucideChevronLeft;
  protected readonly next = LucideChevronRight;
  protected readonly voteIcon = LucideChevronUp;
  protected readonly kinds = feedbackKinds;
  protected readonly label = feedbackLabel;
  protected readonly dots = feedbackDots;
  protected readonly kindFilters = [
    { value: 'all', label: 'Bugs und Ideen' },
    { value: 'bug', label: 'Nur Bugs' },
    { value: 'idea', label: 'Nur Ideen' },
  ];
  protected readonly view = signal<FeedbackDeskView>('active');
  protected readonly kind = signal(FEEDBACK_DESK_START_FILTER.kind);
  protected readonly query = signal(FEEDBACK_DESK_START_FILTER.query);
  protected readonly counts = signal<Partial<FeedbackDeskCounts>>({});
  protected readonly viewOptions = computed(() =>
    groups.flatMap((group) =>
      group.views.map((view) => ({
        value: view.value,
        label:
          view.label + (this.counts()[view.value] ? ' (' + this.counts()[view.value] + ')' : ''),
      })),
    ),
  );
  protected readonly viewTitle = computed(
    () => groups.flatMap((group) => group.views).find((view) => view.value === this.view())?.label,
  );
  protected readonly list = new CommunityList<FeedbackPost>(
    'feedback_list',
    computed(() => {
      const view = this.view();
      return {
        admin: true,
        view,
        status: feedbackStatuses.includes(view as FeedbackStatus) ? view : 'all',
        kind: this.kind(),
        query: this.query().trim(),
        sort: FEEDBACK_DESK_START_FILTER.sort,
      };
    }),
  );
  private readonly viewport =
    typeof matchMedia === 'function' ? matchMedia('(max-width: 1023px)') : null;
  protected readonly compact = signal(this.viewport?.matches ?? false);
  protected readonly selected = signal<number | null>(null);
  private readonly reloadCounts = signal(0);

  constructor() {
    const resize = () => this.compact.set(this.viewport?.matches ?? false);
    this.viewport?.addEventListener('change', resize);
    inject(DestroyRef).onDestroy(() => this.viewport?.removeEventListener('change', resize));
    effect(() => {
      const target = Number(this.target());
      this.selected.set(Number.isSafeInteger(target) && target > 0 ? target : null);
    });
    effect((cleanup) => {
      this.api.revision();
      this.reloadCounts();
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      const key = communityReadKey('feedback_counts', { admin: true });
      const prepared = this.prepared.take<FeedbackDeskCounts>(key);
      if (prepared) {
        this.counts.set(prepared.value);
        return;
      }
      void this.prepared
        .read(key, () => this.api.request<FeedbackDeskCounts>('feedback_counts', { admin: true }))
        .then((counts) => {
          if (!stale) this.counts.set(counts);
        })
        .catch(() => undefined);
    });
  }

  protected choose(view: string | null) {
    this.view.set((view || 'active') as FeedbackDeskView);
  }
  protected changed() {
    this.list.refresh();
    this.reloadCounts.update((v) => v + 1);
  }
  protected seen(change: { id: number; seen: boolean }) {
    this.list.page.update((page) => ({
      ...page,
      items: page.items.map((post) =>
        post.id === change.id ? { ...post, seen: change.seen } : post,
      ),
    }));
    this.reloadCounts.update((v) => v + 1);
  }
}
