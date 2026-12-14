import { DatePipe } from '@angular/common';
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
import { LucideFlag, LucideMerge } from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackPost, FeedbackStatus } from '../community-contracts';
import { feedbackKinds, feedbackLabel, feedbackTones } from './feedback-status';
import { FeedbackVoteComponent } from './feedback-vote.component';
import { MergeFeedbackDialogComponent } from './merge-feedback-dialog.component';

@Component({
  selector: 'app-feedback-post-dialog',
  imports: [
    BadgeComponent,
    ButtonComponent,
    DatePipe,
    CustomCheckboxComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
    FeedbackVoteComponent,
    MergeFeedbackDialogComponent,
  ],
  templateUrl: './feedback-post-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeedbackPostDialogComponent {
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  readonly postId = input.required<number>();
  readonly admin = input.required<boolean>();
  readonly closed = output<void>();
  readonly changed = output<void>();
  readonly voted = output<FeedbackPost>();
  protected readonly mergeIcon = LucideMerge;
  protected readonly flag = LucideFlag;
  protected readonly kinds = feedbackKinds;
  protected readonly tones = feedbackTones;
  protected readonly label = feedbackLabel;
  protected readonly busy = signal(false);
  protected readonly merging = signal(false);
  protected readonly reporting = signal(false);
  protected readonly post = signal<FeedbackPost | null>(null);
  protected readonly failed = signal(false);
  private readonly builder = inject(FormBuilder).nonNullable;
  protected readonly form = this.builder.group({
    status: this.builder.control<FeedbackStatus>('open', Validators.required),
    answer: ['', Validators.maxLength(2000)],
    hidden: false,
    reviewed: false,
  });
  protected readonly reportBody = this.builder.control('', [
    Validators.required,
    Validators.maxLength(2000),
    Validators.pattern(/\S/),
  ]);
  protected readonly statuses = computed(() => {
    const post = this.post();
    return post
      ? (Object.keys(feedbackTones) as FeedbackStatus[]).map((value) => ({
          value,
          label: feedbackLabel(value, post.kind),
        }))
      : [];
  });
  private readonly reload = signal(0);
  private markedId: number | null = null;

  constructor() {
    effect((cleanup) => {
      const id = this.postId(),
        admin = this.admin();
      this.reload();
      this.api.revision();
      this.failed.set(false);
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.api
        .request<FeedbackPost>('feedback_get', { id, admin })
        .then((post) => {
          if (stale) return;
          const current = this.post();
          if (current?.id !== post.id || this.form.pristine)
            this.form.reset({
              status: post.status,
              answer: post.answer ?? '',
              hidden: post.hidden,
              reviewed: false,
            });
          else if (JSON.stringify(post.reports) !== JSON.stringify(current.reports)) {
            this.form.controls.reviewed.reset();
            this.merging.set(false);
          }
          if (post.hidden) this.merging.set(false);
          this.post.set(post);
          if (this.markedId !== id) {
            this.markedId = id;
            void this.api.markRead(admin ? 'feedback_admin' : 'feedback', String(id)).catch(() => {
              this.markedId = null;
            });
          }
        })
        .catch(() => {
          if (stale) return;
          this.failed.set(true);
          this.post.set(null);
          this.merging.set(false);
        });
    });
    effect(() => {
      this.postId();
      this.admin();
      untracked(() => {
        this.post.set(null);
        this.merging.set(false);
        this.markedId = null;
        this.reporting.set(false);
        this.reportBody.reset();
      });
    });
  }

  protected get mergeDisabled() {
    const post = this.post();
    return (
      !post || this.busy() || post.hidden || (post.reported && !this.form.controls.reviewed.value)
    );
  }

  protected get unchanged() {
    const post = this.post();
    if (!post || this.busy() || this.form.invalid) return true;
    const { status, answer, hidden, reviewed } = this.form.getRawValue();
    if (post.reported && !reviewed) return true;
    if (status === 'declined' && !answer.trim()) return true;
    return (
      status === post.status &&
      answer.trim() === (post.answer ?? '') &&
      hidden === post.hidden &&
      !(post.reported && reviewed)
    );
  }
  protected retry() {
    this.reload.update((v) => v + 1);
  }
  protected vote(post: FeedbackPost) {
    this.post.set(post);
    this.voted.emit(post);
  }
  protected merged() {
    this.merging.set(false);
    this.changed.emit();
    this.closed.emit();
  }

  protected async submit() {
    const post = this.post();
    if (!post || this.busy()) return;
    const admin = this.admin();
    if (admin ? this.unchanged : !this.reporting() || this.reportBody.invalid) return;
    this.busy.set(true);
    const id = post.id;
    try {
      if (admin) {
        const { answer, status, hidden } = this.form.getRawValue();
        await this.api.request('feedback_update', {
          admin,
          id,
          status,
          answer: answer.trim(),
          hidden,
        });
        this.toast.success('Beitrag aktualisiert.');
      } else {
        await this.api.request('feedback_report', {
          admin,
          id,
          body: this.reportBody.value.trim(),
        });
        this.toast.success('Deine Meldung ist eingegangen.');
      }
      this.changed.emit();
      this.closed.emit();
    } catch {
      this.toast.error(
        admin
          ? 'Beitrag konnte nicht gespeichert werden.'
          : 'Meldung konnte nicht gesendet werden.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
