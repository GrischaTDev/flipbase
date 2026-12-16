import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  LucideAtSign,
  LucideCopy,
  LucideFlag,
  LucideMessagesSquare,
  LucideReply,
  LucideShieldCheck,
} from '@lucide/angular';
import { CommunityRoleBadgeComponent } from './community-role-badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import type { ChatMenu, MessageAction } from './community-chat.models';

@Component({
  selector: 'app-chat-actions',
  templateUrl: './chat-actions.component.html',
  imports: [CommunityRoleBadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'fixed z-[80] max-h-[calc(100dvh-16px)] w-60 max-w-[calc(100vw-16px)] overflow-auto rounded-xl border border-fb-border bg-fb-surface p-1 shadow-xl',
    role: 'dialog',
    '[attr.aria-label]': 'menu().message.author.name',
    '[style.top.px]': 'position().top',
    '[style.left.px]': 'position().left',
    // WebKit fokussiert sonst beim Drücken das umgebende main und schließt
    // das Menü noch vor dem Klick. Der Tastaturfokus bleibt im Dialog.
    '(mousedown)': 'keepFocus($event)',
    '(document:pointerdown)': 'dismissOutside($event)',
    '(document:focusin)': 'dismissOutside($event)',
    '(window:resize)': 'closed.emit()',
    '(keydown)': 'key($event)',
  },
})
export class ChatActionsComponent {
  readonly menu = input.required<ChatMenu>();
  readonly mine = input(false);
  readonly admin = input(false);
  readonly writable = input(false);
  readonly direct = input(false);
  readonly action = output<MessageAction>();
  readonly closed = output<void>();
  protected readonly icons = {
    mention: LucideAtSign,
    copy: LucideCopy,
    flag: LucideFlag,
    chat: LucideMessagesSquare,
    reply: LucideReply,
    review: LucideShieldCheck,
  };
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly position = signal({ left: 0, top: 0 });

  constructor() {
    afterNextRender(() => {
      const el = this.host.nativeElement;
      this.position.set({
        left: Math.max(8, Math.min(this.menu().x, window.innerWidth - el.offsetWidth - 8)),
        top: Math.max(8, Math.min(this.menu().y, window.innerHeight - el.offsetHeight - 8)),
      });
      el.querySelector('button')?.focus({ preventScroll: true });
    });
  }
  protected keepFocus(event: MouseEvent): void {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (!button) return;
    event.preventDefault();
    button.focus({ preventScroll: true });
  }
  protected dismissOutside(event: Event): void {
    if (event.target instanceof Node && !this.host.nativeElement.contains(event.target))
      this.closed.emit();
  }
  protected key(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closed.emit();
      this.menu().anchor.focus({ preventScroll: true });
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const buttons = Array.from(this.host.nativeElement.querySelectorAll('button'));
      const current = buttons.findIndex((b) => b === event.target);
      event.preventDefault();
      buttons[
        (current + buttons.length + (event.key === 'ArrowUp' ? -1 : 1)) % buttons.length
      ]?.focus();
    }
  }
}
