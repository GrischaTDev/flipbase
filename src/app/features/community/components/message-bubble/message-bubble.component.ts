import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-message-bubble',
  templateUrl: './message-bubble.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 max-w-[82%] flex-col gap-1 sm:max-w-[76%]',
    '[class.ml-auto]': 'outgoing()',
    '[class.items-end]': 'outgoing()',
    '[class.items-start]': '!outgoing()',
  },
})
export class MessageBubbleComponent {
  readonly outgoing = input.required<boolean>();
}
