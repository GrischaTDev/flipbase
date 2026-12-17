import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideDynamicIcon, LucideThumbsUp } from '@lucide/angular';

@Component({
  selector: 'app-feedback-score',
  imports: [LucideDynamicIcon],
  templateUrl: './feedback-score.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0' },
})
export class FeedbackScoreComponent {
  readonly votes = input.required<number>();
  protected readonly icon = LucideThumbsUp;
}
