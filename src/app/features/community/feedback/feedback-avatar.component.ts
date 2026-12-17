import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { feedbackAvatarColor, feedbackInitials } from './feedback-status';

/** Rundes Namenskürzel für Autorinnen und Teammitglieder. Der Name steht immer daneben. */
@Component({
  selector: 'app-feedback-avatar',
  templateUrl: './feedback-avatar.component.html',
  host: { class: 'inline-flex shrink-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeedbackAvatarComponent {
  readonly name = input.required<string>();
  readonly size = input<'sm' | 'md' | 'lg'>('md');
  /** Flipbase-Team: Logo-Gelb und eckiger statt rund. */
  readonly team = input(false);
  protected readonly initials = computed(() => (this.team() ? 'F' : feedbackInitials(this.name())));
  protected readonly classes = computed(
    () =>
      (this.team()
        ? 'rounded-lg bg-fb-brand text-fb-on-accent font-bold '
        : 'rounded-full font-semibold ') +
      (this.team() ? '' : feedbackAvatarColor(this.name()) + ' ') +
      { sm: 'size-5 text-micro', md: 'size-6 text-micro', lg: 'size-9 text-label' }[this.size()],
  );
}
