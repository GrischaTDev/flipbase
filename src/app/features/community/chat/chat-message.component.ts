import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import { LucideFlag, LucideReply, LucideShieldCheck } from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import {
  type ChatMenu,
  type ChatMessage,
  initials,
  messageParts,
  type MessageAction,
} from './community-chat.models';

@Component({
  selector: 'app-chat-message',
  imports: [BadgeComponent, ButtonComponent, DatePipe],
  templateUrl: './chat-message.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', '[attr.data-message-id]': 'message().id' },
})
export class ChatMessageComponent {
  readonly message = input.required<ChatMessage>();
  readonly mine = input(false);
  readonly readOnly = input(false);
  readonly flagged = input(false);
  readonly admin = input(false);
  readonly replyAllowed = input(false);
  readonly menu = output<ChatMenu>();
  readonly action = output<MessageAction>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly parts = computed(() => messageParts(this.message()));
  protected readonly initials = initials;
  protected readonly flag = LucideFlag;
  protected readonly reply = LucideReply;
  protected readonly shield = LucideShieldCheck;
  protected readonly colors = [
    'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
    'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
    'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200',
    'bg-cyan-100 text-cyan-900 dark:bg-cyan-950 dark:text-cyan-200',
    'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  ];
  protected readonly color = computed(
    () => this.colors[this.message().author.id.charCodeAt(0) % this.colors.length],
  );

  protected showActions(event: MouseEvent): void {
    if (this.readOnly()) return;
    event.preventDefault();
    const anchor =
      (event.target instanceof Element && event.target.closest('button')) ||
      this.host.nativeElement.querySelector('button');
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const pointer = event.type === 'contextmenu' && (event.clientX !== 0 || event.clientY !== 0);
    this.menu.emit({
      message: this.message(),
      anchor,
      x: pointer ? event.clientX : rect.left,
      y: pointer ? event.clientY : rect.bottom + 4,
    });
  }
}
