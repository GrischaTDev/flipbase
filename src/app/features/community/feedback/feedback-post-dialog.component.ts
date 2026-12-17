import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideBug,
  LucideDynamicIcon,
  LucideFlag,
  LucideHeadset,
  LucideLightbulb,
} from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackPost } from '../community-contracts';
import { FeedbackAvatarComponent } from './feedback-avatar.component';
import { feedbackDots, feedbackKinds, feedbackLabel } from './feedback-status';
import { FeedbackTimePipe } from './feedback-time.pipe';
import { FeedbackVoteComponent } from './feedback-vote.component';

interface TimelineStep {
  label: string;
  at: string | null;
  dot: string;
  state: 'past' | 'current' | 'next';
}

@Component({
  selector: 'app-feedback-post-dialog',
  imports: [
    BadgeComponent,
    ButtonComponent,
    LoadingIndicatorComponent,
    LucideDynamicIcon,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
    FeedbackAvatarComponent,
    FeedbackTimePipe,
    FeedbackVoteComponent,
  ],
  templateUrl: './feedback-post-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeedbackPostDialogComponent {
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  readonly postId = input.required<number>();
  /** Teamkonten erhalten einen Weg in den Support-Arbeitsplatz. */
  readonly staff = input(false);
  readonly closed = output<void>();
  readonly changed = output<void>();
  readonly voted = output<FeedbackPost>();
  protected readonly flag = LucideFlag;
  protected readonly deskIcon = LucideHeadset;
  protected readonly bugIcon = LucideBug;
  protected readonly ideaIcon = LucideLightbulb;
  protected readonly kinds = feedbackKinds;
  protected readonly dots = feedbackDots;
  protected readonly label = feedbackLabel;
  protected readonly busy = signal(false);
  protected readonly reporting = signal(false);
  protected readonly post = signal<FeedbackPost | null>(null);
  protected readonly failed = signal(false);
  protected readonly reportBody = inject(FormBuilder).nonNullable.control('', [
    Validators.required,
    Validators.maxLength(2000),
    Validators.pattern(/\S/),
  ]);
  /** Eingereicht, jeder Statuswechsel und der nächste erwartete Schritt. */
  protected readonly timeline = computed<TimelineStep[]>(() => {
    const post = this.post();
    if (!post) return [];
    const history = post.history ?? [];
    const steps: TimelineStep[] = [
      { label: 'Eingereicht', at: post.createdAt, dot: feedbackDots.open, state: 'past' },
      ...history.map((change) => ({
        label: feedbackLabel(change.status, post.kind),
        at: change.at,
        dot: feedbackDots[change.status],
        state: 'past' as const,
      })),
    ];
    // Beiträge aus der Zeit vor dem Verlauf zeigen ihren aktuellen Status ohne Zeitpunkt.
    if (!history.length && post.status !== 'open')
      steps.push({
        label: feedbackLabel(post.status, post.kind),
        at: null,
        dot: feedbackDots[post.status],
        state: 'past',
      });
    steps[steps.length - 1] = { ...steps[steps.length - 1], state: 'current' };
    if (post.status !== 'done' && post.status !== 'declined')
      steps.push({
        label: feedbackLabel('done', post.kind),
        at: null,
        dot: '',
        state: 'next',
      });
    return steps;
  });
  private readonly reload = signal(0);
  private markedId: number | null = null;

  constructor() {
    effect((cleanup) => {
      const id = this.postId();
      this.reload();
      this.api.revision();
      this.failed.set(false);
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.api
        .request<FeedbackPost>('feedback_get', { id, admin: false })
        .then((post) => {
          if (stale) return;
          this.post.set(post);
          if (this.markedId !== id) {
            this.markedId = id;
            void this.api.markRead('feedback', String(id)).catch(() => {
              this.markedId = null;
            });
          }
        })
        .catch(() => {
          if (stale) return;
          this.failed.set(true);
          this.post.set(null);
        });
    });
    effect(() => {
      this.postId();
      untracked(() => {
        this.post.set(null);
        this.markedId = null;
        this.reporting.set(false);
        this.reportBody.reset();
      });
    });
  }

  protected retry() {
    this.reload.update((v) => v + 1);
  }
  protected vote(post: FeedbackPost) {
    this.post.update((current) => (current ? { ...current, ...post } : post));
    this.voted.emit(post);
  }

  protected async report() {
    const post = this.post();
    if (!post || this.busy() || !this.reporting() || this.reportBody.invalid) return;
    this.busy.set(true);
    try {
      await this.api.request('feedback_report', {
        admin: false,
        id: post.id,
        body: this.reportBody.value.trim(),
      });
      this.toast.success('Deine Meldung ist eingegangen.');
      this.changed.emit();
      this.closed.emit();
    } catch {
      this.toast.error('Meldung konnte nicht gesendet werden.');
    } finally {
      this.busy.set(false);
    }
  }
}
