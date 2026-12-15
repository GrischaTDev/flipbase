import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { LucideAtSign, LucideSend, LucideX } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { EmojiPickerComponent } from '../emoji-picker.component';
import { RecentEmojisService } from '../recent-emojis.service';
import type { CommunityPerson } from '../community-contracts';
import {
  type ChatDraft,
  type ChatQuote,
  mentionAtCaret,
  retainedMentions,
} from './community-chat.models';
import { chatPeopleSearch } from './chat-people-search';

@Component({
  selector: 'app-chat-composer',
  imports: [ButtonComponent, TextFieldComponent, EmojiPickerComponent],
  templateUrl: './chat-composer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block shrink-0',
    '(document:pointerdown)': 'dismissOutside($event)',
    '(focusout)': 'dismissOutside($event)',
  },
})
export class ChatComposerComponent {
  readonly draft = input.required<ChatDraft>();
  readonly people = input.required<readonly CommunityPerson[]>();
  readonly peer = input<CommunityPerson | null>(null);
  readonly request = input(false);
  readonly busy = input(false);
  readonly changed = output<ChatDraft>();
  readonly submitMessage = output<void>();
  private readonly toast = inject(ToastService);
  private readonly recentEmojis = inject(RecentEmojisService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly icons = { at: LucideAtSign, send: LucideSend, close: LucideX };
  protected readonly placeholder = computed(() => {
    const person = this.peer();
    if (!person) return 'Nachricht an alle …';
    return (this.request() ? 'Anfrage an ' : 'Nachricht an ') + person.name + ' …';
  });
  protected readonly match = signal<ReturnType<typeof mentionAtCaret>>(null);
  protected readonly selected = signal(0);
  protected readonly search = chatPeopleSearch(
    computed(() => this.match()?.query ?? null),
    this.people,
  );
  protected readonly suggestions = computed(() => this.search.people().slice(0, 5));
  protected readonly announcement = computed(() => {
    const current = this.suggestions()[this.selected()];
    if (!this.match()) return '';
    if (current) return current.name + ' · @' + current.handle;
    return this.search.error() || (this.search.pending() ? 'Suche …' : 'Keine passenden Personen');
  });

  private area(): HTMLTextAreaElement | null {
    return this.host.nativeElement.querySelector('textarea');
  }
  protected dismissOutside(event: Event): void {
    const node = event instanceof FocusEvent ? event.relatedTarget : event.target;
    if (node instanceof Node && !this.host.nativeElement.contains(node)) this.match.set(null);
  }
  setReply(reply: ChatQuote | null): void {
    this.changed.emit({ ...this.draft(), reply, clientId: crypto.randomUUID() });
    this.focus();
  }
  focus(): void {
    this.area()?.focus({ preventScroll: true });
  }

  protected edit(body: string): void {
    this.changed.emit({
      ...this.draft(),
      body,
      mentions: retainedMentions(body, this.draft().mentions),
      clientId: crypto.randomUUID(),
    });
    this.updateMatch();
  }
  protected updateMatch(event?: Event): void {
    if (event && !(event.target instanceof HTMLTextAreaElement)) return;
    const field = this.area();
    if (!field || this.peer()) return;
    this.selected.set(0);
    this.match.set(mentionAtCaret(field.value, field.selectionStart));
  }
  protected insertEmoji(symbol: string): void {
    if (this.insert(symbol)) this.recentEmojis.remember(symbol);
  }

  insert(text: string, person?: CommunityPerson, replace = false): boolean {
    const field = this.area();
    if (!field || this.busy()) return false;
    const start = replace ? (this.match()?.start ?? field.selectionStart) : field.selectionStart;
    const prefix =
      text.startsWith('@') && start > 0 && !/\s/.test(field.value[start - 1]) ? ' ' : '';
    const next = prefix + text;
    if (field.value.length - (field.selectionEnd - start) + next.length > 2000) {
      this.toast.warning('Deine Nachricht ist zu lang.');
      return false;
    }
    const mentions = this.draft().mentions;
    if (person && !mentions.some((p) => p.id === person.id) && mentions.length >= 8) {
      this.toast.warning('Du kannst höchstens acht Personen erwähnen.');
      return false;
    }
    field.setRangeText(next, start, field.selectionEnd, 'end');
    // Die Textfeld-Komponente erhält denselben Eingabevorgang wie beim Tippen.
    field.dispatchEvent(new Event('input', { bubbles: true }));
    if (person) {
      const retained = retainedMentions(field.value, [
        ...mentions.filter((p) => p.id !== person.id),
        person,
      ]);
      this.changed.emit({
        ...this.draft(),
        body: field.value,
        mentions: retained,
        clientId: crypto.randomUUID(),
      });
      this.match.set(null);
    }
    this.focus();
    return true;
  }
  mention(person: CommunityPerson, replace = false): void {
    this.insert('@' + person.handle + ' ', person, replace);
  }
  protected key(event: KeyboardEvent): void {
    if (!(event.target instanceof HTMLTextAreaElement) || event.isComposing) return;
    if (this.match()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.match.set(null);
        return;
      }
      const size = this.suggestions().length;
      if (size && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        this.selected.update((i) => (i + size + (event.key === 'ArrowUp' ? -1 : 1)) % size);
        this.host.nativeElement
          .querySelectorAll('[data-mention]')
          .item(this.selected())
          ?.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const selected = this.suggestions()[this.selected()];
        if (selected) this.mention(selected, true);
        else if (!this.search.pending()) this.match.set(null);
        return;
      }
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !window.matchMedia('(pointer:coarse)').matches
    ) {
      event.preventDefault();
      this.send();
    }
  }
  protected send(): void {
    if (this.busy() || !this.draft().body.trim()) return;
    this.match.set(null);
    this.submitMessage.emit();
  }
}
