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
  LucideArrowLeft,
  LucideChevronUp,
  LucideDynamicIcon,
  LucideEye,
  LucideEyeOff,
  LucideMail,
  LucideMerge,
} from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../shared/components/segmented-choice/segmented-choice.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackKind, FeedbackPost, FeedbackStatus } from '../community-contracts';
import { feedbackActivityText } from './feedback-activity';
import { FeedbackAvatarComponent } from './feedback-avatar.component';
import { feedbackDots, feedbackKinds, feedbackLabel, feedbackStatuses } from './feedback-status';
import { FeedbackTimePipe } from './feedback-time.pipe';
import { MergeFeedbackDialogComponent } from './merge-feedback-dialog.component';

type ReplyMode = 'answer' | 'note';

/** Rechte Spalte des Arbeitsplatzes: einen Beitrag prüfen, beantworten und einordnen. */
@Component({
  selector: 'app-feedback-desk-detail',
  imports: [
    BadgeComponent,
    ButtonComponent,
    LoadingIndicatorComponent,
    LucideDynamicIcon,
    ReactiveFormsModule,
    SegmentedChoiceComponent,
    TextFieldComponent,
    FeedbackAvatarComponent,
    FeedbackTimePipe,
    MergeFeedbackDialogComponent,
  ],
  templateUrl: './feedback-desk-detail.component.html',
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeedbackDeskDetailComponent {
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  readonly postId = input.required<number>();
  readonly compact = input(false);
  readonly back = output<void>();
  /** Liste und Zähler neu laden. */
  readonly changed = output<void>();
  /** Lesestand des eigenen Kontos für diesen Beitrag. */
  readonly seen = output<{ id: number; seen: boolean }>();
  protected readonly backIcon = LucideArrowLeft;
  protected readonly voteIcon = LucideChevronUp;
  protected readonly unreadIcon = LucideMail;
  protected readonly mergeIcon = LucideMerge;
  protected readonly hideIcon = LucideEyeOff;
  protected readonly showIcon = LucideEye;
  protected readonly dots = feedbackDots;
  protected readonly kinds = feedbackKinds;
  protected readonly label = feedbackLabel;
  protected readonly post = signal<FeedbackPost | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal<string | null>(null);
  protected readonly merging = signal(false);
  protected readonly replyMode = signal<ReplyMode>('answer');
  /** Ablehnung wartet auf die nötige öffentliche Begründung. */
  protected readonly declining = signal(false);
  protected readonly replyModes: SegmentedChoiceOption<ReplyMode>[] = [
    { value: 'answer', label: 'Öffentliche Antwort' },
    { value: 'note', label: 'Interne Notiz' },
  ];
  protected readonly kindOptions: SegmentedChoiceOption<FeedbackKind>[] = [
    { value: 'bug', label: 'Bug' },
    { value: 'idea', label: 'Idee' },
  ];
  protected readonly statusOptions = computed<SegmentedChoiceOption<FeedbackStatus>[]>(() =>
    feedbackStatuses.map((value) => ({
      value,
      label: feedbackLabel(value, this.post()?.kind ?? null),
    })),
  );
  private readonly builder = inject(FormBuilder).nonNullable;
  protected readonly answer = this.builder.control('', Validators.maxLength(2000));
  protected readonly note = this.builder.control('', [
    Validators.required,
    Validators.maxLength(2000),
    Validators.pattern(/\S/),
  ]);
  protected readonly activity = computed(() => {
    const post = this.post();
    if (!post) return [];
    return [
      ...(post.activity ?? []).map((entry) => ({
        who: entry.actor,
        text: feedbackActivityText(entry, post.kind),
        note: entry.kind === 'note' ? entry.body : null,
        at: entry.at,
      })),
      {
        who: post.author,
        text: post.author + ' hat den Beitrag erstellt.',
        note: null,
        at: post.createdAt,
      },
    ];
  });
  private readonly reload = signal(0);
  private openedId: number | null = null;

  constructor() {
    effect((cleanup) => {
      const id = this.postId();
      this.reload();
      this.api.revision();
      this.failed.set(false);
      // Nur das erste Laden zählt als Öffnen, Live-Aktualisierungen nicht.
      const view = untracked(() => this.openedId !== id);
      this.openedId = id;
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.api
        .request<FeedbackPost>('feedback_get', { id, admin: true, view })
        .then((post) => {
          if (stale) return;
          const previous = untracked(this.post);
          if (previous?.id !== post.id || this.answer.pristine)
            this.answer.reset(post.answer ?? '');
          this.post.set(post);
          if (view) {
            this.seen.emit({ id: post.id, seen: true });
            void this.api.markRead('feedback_admin', String(post.id)).catch(() => undefined);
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
        this.merging.set(false);
        this.declining.set(false);
        this.replyMode.set('answer');
        this.note.reset();
      });
    });
  }

  protected retry() {
    this.reload.update((v) => v + 1);
  }

  protected setStatus(status: FeedbackStatus | null) {
    const post = this.post();
    if (!post || !status || status === post.status) return;
    if (status === 'declined' && !post.answer) {
      // Ohne Begründung wird nicht abgelehnt: erst die öffentliche Antwort schreiben.
      this.declining.set(true);
      this.replyMode.set('answer');
      this.answer.markAsTouched();
      return;
    }
    this.declining.set(false);
    void this.run('status', 'feedback_set', { status }, 'Status gespeichert.');
  }
  protected setKind(kind: FeedbackKind | null) {
    const post = this.post();
    if (!post || !kind || kind === post.kind) return;
    void this.run('kind', 'feedback_set', { kind }, 'Art geändert.');
  }
  protected toggleAssignment() {
    const post = this.post();
    if (!post) return;
    void this.run('assign', 'feedback_assign', { assigned: !post.assignee?.me });
  }
  protected toggleHidden() {
    const post = this.post();
    if (!post) return;
    void this.run(
      'hide',
      'feedback_set',
      { hidden: !post.hidden },
      post.hidden ? 'Beitrag wieder sichtbar.' : 'Beitrag ausgeblendet.',
    );
  }
  protected closeReports() {
    void this.run('reports', 'feedback_set', { closeReports: true }, 'Meldungen geschlossen.');
  }
  protected async markUnread() {
    const post = this.post();
    if (!post || this.busy()) return;
    this.busy.set('seen');
    try {
      await this.api.request('feedback_seen', { admin: true, id: post.id, seen: false });
      this.post.set({ ...post, seen: false });
      this.seen.emit({ id: post.id, seen: false });
      this.changed.emit();
      this.back.emit();
    } catch {
      this.toast.error('Lesestand konnte nicht geändert werden.');
    } finally {
      this.busy.set(null);
    }
  }
  protected async sendReply() {
    const post = this.post();
    if (!post) return;
    if (this.replyMode() === 'note') {
      if (this.note.invalid) return;
      if (
        await this.run(
          'note',
          'feedback_note',
          { body: this.note.value.trim() },
          'Notiz gespeichert.',
        )
      )
        this.note.reset();
      return;
    }
    const answer = this.answer.value.trim();
    if (this.declining() && !answer) {
      this.answer.markAsTouched();
      return;
    }
    const done = await this.run(
      'answer',
      'feedback_set',
      this.declining() ? { answer, status: 'declined' } : { answer },
      this.declining()
        ? 'Beitrag abgelehnt.'
        : answer
          ? 'Antwort veröffentlicht.'
          : 'Antwort entfernt.',
    );
    if (done) {
      this.declining.set(false);
      this.answer.markAsPristine();
    }
  }
  protected merged() {
    this.merging.set(false);
    this.changed.emit();
    this.back.emit();
  }
  protected get answerError(): string | null {
    return this.declining() && !this.answer.value.trim()
      ? 'Für eine Ablehnung braucht es eine öffentliche Antwort.'
      : null;
  }
  protected get replyAction(): string {
    if (this.replyMode() === 'note') return 'Notiz speichern';
    if (this.declining()) return 'Ablehnen und antworten';
    if (!this.post()?.answer) return 'Antwort veröffentlichen';
    return this.answer.value.trim() ? 'Antwort aktualisieren' : 'Antwort entfernen';
  }
  protected get replyDisabled(): boolean {
    if (this.busy()) return true;
    if (this.replyMode() === 'note') return this.note.invalid;
    if (this.answer.invalid) return true;
    const value = this.answer.value.trim();
    if (this.declining()) return !value;
    return value === (this.post()?.answer ?? '');
  }

  private async run(
    task: string,
    action: string,
    payload: Record<string, unknown>,
    success?: string,
  ): Promise<boolean> {
    const post = this.post();
    if (!post || this.busy()) return false;
    this.busy.set(task);
    try {
      await this.api.request(action, { admin: true, id: post.id, ...payload });
      if (success) this.toast.success(success);
      this.changed.emit();
      this.reload.update((v) => v + 1);
      return true;
    } catch (error) {
      this.toast.error(
        'Änderung konnte nicht gespeichert werden.',
        error instanceof Error ? error.message : undefined,
      );
      return false;
    } finally {
      this.busy.set(null);
    }
  }
}
