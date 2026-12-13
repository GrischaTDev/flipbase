import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { LucideThumbsUp } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackPost } from '../community-contracts';
import { FeedbackScoreComponent } from './feedback-score.component';

@Component({
  selector: 'app-feedback-vote',
  templateUrl: './feedback-vote.component.html',
  imports: [ButtonComponent, FeedbackScoreComponent],
  host: { class: 'block w-17 shrink-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeedbackVoteComponent {
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  readonly post = input.required<FeedbackPost>();
  readonly admin = input.required<boolean>();
  readonly voted = output<FeedbackPost>();
  protected readonly busy = signal(false);
  protected readonly icon = LucideThumbsUp;
  protected readonly action = computed(() =>
    this.post().voted
      ? 'Stimme zurücknehmen'
      : this.post().kind === 'bug'
        ? 'Betrifft mich'
        : 'Wünsche ich mir',
  );

  protected async vote() {
    if (this.busy() || this.admin()) return;
    this.busy.set(true);
    const post = this.post();
    try {
      const updated = await this.api.request<FeedbackPost>('feedback_vote', {
        admin: false,
        id: post.id,
        voted: !post.voted,
      });
      this.voted.emit(updated);
    } catch {
      this.toast.error('Deine Stimme konnte nicht gespeichert werden.');
    } finally {
      this.busy.set(false);
    }
  }
}
