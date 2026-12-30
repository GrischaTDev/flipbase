import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideCheck } from '@lucide/angular';
import {
  BadgeComponent,
  type BadgeTone,
} from '../../../../../../shared/components/badge/badge.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';

@Component({
  selector: 'app-vinted-chat-pending-bubble',
  imports: [BadgeComponent, LoadingIndicatorComponent, LucideCheck],
  templateUrl: './vinted-chat-pending-bubble.component.html',
  styleUrl: './vinted-chat-pending-bubble.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ml-auto block w-fit max-w-[90%] sm:max-w-[78%]' },
})
export class VintedChatPendingBubbleComponent {
  readonly sent = input(false);
  readonly pending = input.required<boolean>();
  readonly statusLabel = input.required<string>();
  readonly statusTone = input<BadgeTone>('neutral');
}
