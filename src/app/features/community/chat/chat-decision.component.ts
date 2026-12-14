import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import { type ChatReport, errorText } from './community-chat.models';

export type ChatDecisionMode = 'dismiss' | 'decide' | 'revoke';

@Component({
  selector: 'app-chat-decision',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    ModalShellComponent,
    TextFieldComponent,
  ],
  templateUrl: './chat-decision.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatDecisionComponent {
  readonly report = input.required<ChatReport>();
  readonly mode = input.required<ChatDecisionMode>();
  readonly closed = output<void>();
  readonly decided = output<void>();
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  protected readonly titles = {
    decide: 'Maßnahme',
    revoke: 'Maßnahme aufheben',
    dismiss: 'Meldung verwerfen',
  };
  protected readonly actions = { decide: 'Bestätigen', revoke: 'Aufheben', dismiss: 'Verwerfen' };
  protected readonly measures = [
    { value: 'warn', label: 'Verwarnen' },
    { value: '1', label: '1 Stunde stummschalten' },
    { value: '24', label: '24 Stunden stummschalten' },
    { value: '168', label: '7 Tage stummschalten' },
    { value: 'ban', label: 'Dauerhaft vom Chat ausschließen' },
  ];
  protected readonly measure = signal<string | null>('warn');
  protected readonly reason = signal('');
  protected readonly hide = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly valid = computed(
    () => !!this.reason().trim() && (this.mode() !== 'decide' || !!this.measure()),
  );

  protected async confirm(): Promise<void> {
    if (this.busy() || !this.valid()) return;
    this.busy.set(true);
    this.error.set('');
    const measure = this.measure();
    const hours = Number(measure);
    const action = this.mode() === 'decide' ? (hours ? 'mute' : measure) : this.mode();
    try {
      await this.api.request('chat_decide', {
        id: this.report().id,
        action,
        reason: this.reason().trim(),
        ...(action === 'mute' ? { hours } : {}),
        hide: this.mode() === 'decide' && !this.report().private && this.hide(),
      });
      this.toast.success(
        this.mode() === 'revoke' ? 'Maßnahme aufgehoben' : 'Entscheidung gespeichert',
      );
      this.decided.emit();
    } catch (error) {
      this.error.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }
}
