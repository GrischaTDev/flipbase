import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import { ChatMessageComponent } from './chat-message.component';
import { type ChatMessage, errorText } from './community-chat.models';

@Component({
  selector: 'app-chat-report',
  imports: [
    BadgeComponent,
    ButtonComponent,
    ChatMessageComponent,
    CustomSelectComponent,
    ModalShellComponent,
    TextFieldComponent,
  ],
  templateUrl: './chat-report.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatReportComponent {
  readonly message = input.required<ChatMessage>();
  readonly direct = input(false);
  readonly closed = output<void>();
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  protected readonly reasons = [
    'Beleidigung',
    'Belästigung',
    'Spam',
    'Private Daten',
    'Sonstiges',
  ].map((value) => ({ value, label: value }));
  protected readonly reason = signal<string | null>('Beleidigung');
  protected readonly body = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected async submit(): Promise<void> {
    if (this.busy() || !this.reason() || !this.body().trim()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.request<{ id: number }>('chat_report', {
        messageId: this.message().id,
        private: this.direct(),
        reason: this.reason(),
        body: this.body().trim(),
      });
      this.toast.success('Meldung M-' + result.id + ' eingegangen');
      this.closed.emit();
    } catch (error) {
      this.error.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }
}
