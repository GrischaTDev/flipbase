import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injectable,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { LucideSend } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { EmojiPickerComponent } from '../emoji-picker.component';
import { RecentEmojisService } from '../recent-emojis.service';
import { TicketMessageService } from './ticket-message.service';
import { screenshotError, TicketScreenshotComponent } from './ticket-screenshot.component';

interface TicketDraft {
  body: string;
  file: File | null;
  waiting: boolean;
}
/** Ungesendete Texte und Dateien bleiben nur während des Aufenthalts in der Ticketansicht. */
@Injectable()
export class TicketDrafts {
  private readonly drafts = signal(new Map<string, TicketDraft>());
  get(key: string) {
    return this.drafts().get(key) ?? { body: '', file: null, waiting: true };
  }
  set(key: string, draft: TicketDraft) {
    this.drafts.update((existing) => {
      const next = new Map(existing);
      if (!draft.body && !draft.file && draft.waiting) next.delete(key);
      else next.set(key, draft);
      return next;
    });
  }
}

@Component({
  selector: 'app-ticket-reply',
  host: { class: 'block shrink-0 p-2 sm:p-4' },
  imports: [
    ButtonComponent,
    CustomCheckboxComponent,
    EmojiPickerComponent,
    TextFieldComponent,
    TicketScreenshotComponent,
  ],
  templateUrl: './ticket-reply.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TicketReplyComponent {
  readonly ticketId = input.required<number>();
  readonly admin = input.required<boolean>();
  readonly sent = output<void>();
  private readonly messages = inject(TicketMessageService);
  private readonly toast = inject(ToastService);
  private readonly drafts = inject(TicketDrafts);
  private readonly recentEmojis = inject(RecentEmojisService);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly key = computed(() => this.admin() + ':' + this.ticketId());
  protected readonly draft = computed(() => this.drafts.get(this.key()));
  protected readonly busy = computed(() => this.messages.sending().has(this.ticketId()));
  protected readonly sendIcon = LucideSend;
  protected readonly disabled = computed(
    () =>
      this.busy() ||
      !this.draft().body.trim() ||
      this.draft().body.length > 2000 ||
      !!screenshotError(this.draft().file),
  );

  protected edit(changes: Partial<TicketDraft>) {
    this.drafts.set(this.key(), { ...this.draft(), ...changes });
  }

  protected emoji(symbol: string) {
    if (this.busy()) return;
    const area = this.host.nativeElement.querySelector('textarea');
    if (!area) return;
    if (area.value.length - area.selectionEnd + area.selectionStart + symbol.length > 2000) {
      this.toast.error('Die Nachricht ist zu lang.');
      return;
    }
    area.setRangeText(symbol, area.selectionStart, area.selectionEnd, 'end');
    this.edit({ body: area.value });
    this.recentEmojis.remember(symbol);
    area.focus();
  }
  protected keydown(event: KeyboardEvent) {
    if (
      !(event.target instanceof HTMLTextAreaElement) ||
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.isComposing ||
      window.matchMedia?.('(pointer:coarse)').matches
    )
      return;
    event.preventDefault();
    void this.send();
  }
  protected async send() {
    if (this.disabled()) return;
    const id = this.ticketId(),
      key = this.key(),
      { body, file, waiting } = this.draft();
    try {
      await this.messages.submit(
        { id, admin: this.admin(), waiting: this.admin() ? waiting : undefined },
        body.trim(),
        file,
      );
      this.drafts.set(key, { body: '', file: null, waiting: true });
      if (key === this.key()) this.sent.emit();
    } catch (error) {
      this.toast.error(
        'Antwort zu FB-' + id + ' nicht gesendet',
        error instanceof Error ? error.message : 'Bitte versuche es erneut.',
      );
    }
  }
}
