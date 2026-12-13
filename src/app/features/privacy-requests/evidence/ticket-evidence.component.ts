import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import {
  optionsFor,
  recordKinds,
  type EvidenceMessage,
  type RecordKind,
  type TicketEvidence,
} from '../privacy-contracts';
import { safeEvidenceImage } from '../privacy-dates';
import { PrivacyRequestService, requestError } from '../privacy-request.service';
import { evidenceChange, existingDeadline } from './evidence-change';

@Component({
  selector: 'app-ticket-evidence',
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    ModalShellComponent,
    TextFieldComponent,
  ],
  templateUrl: './ticket-evidence.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TicketEvidenceComponent {
  readonly ticketId = input.required<number>();
  readonly closed = output<void>();
  readonly reviewed = output<void>();
  private readonly api = inject(PrivacyRequestService);
  private readonly toast = inject(ToastService);
  private readonly revision = signal(0);
  protected readonly data = signal<TicketEvidence | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal<'archive' | 'classify' | 'image' | null>(null);
  protected readonly selected = signal<EvidenceMessage | null>(null);
  protected readonly kind = signal<RecordKind | null>(null);
  protected readonly recordKinds = recordKinds;
  protected readonly existingDeadline = existingDeadline;
  protected readonly kinds = computed(() =>
    optionsFor(recordKinds).filter(
      (option) => this.selected()?.archiveKind !== 'receipt' || option.value === 'receipt',
    ),
  );
  protected readonly year = signal('');
  protected readonly image = signal<{ id: number; src: string } | null>(null);
  protected readonly viewedImage = signal<number | null>(null);
  protected readonly includeImage = signal(false);
  protected readonly checked = signal(false);
  protected get candidate() {
    const message = this.selected();
    if (!message) return null;
    return evidenceChange(
      message,
      this.kind(),
      this.year(),
      this.includeImage() && this.viewedImage() === message.id && this.image()?.id === message.id,
    );
  }
  constructor() {
    effect((cleanup) => {
      const ticketId = this.ticketId();
      this.revision();
      this.data.set(null);
      this.error.set(null);
      this.reset();
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.api
        .request('evidence', { ticketId })
        .then((data) => {
          if (stale) return;
          if (data.id !== ticketId) throw new Error('Das Ticket stimmt nicht überein.');
          this.data.set(data);
        })
        .catch((error) => {
          if (!stale) this.error.set(requestError(error));
        });
    });
  }
  protected reload() {
    this.revision.update((value) => value + 1);
  }
  protected reset(message: EvidenceMessage | null = null) {
    this.selected.set(message);
    this.kind.set(message?.archiveKind ?? null);
    this.year.set(message?.archiveYear?.toString() ?? '');
    if (!message || this.image()?.id !== message.id) {
      this.image.set(null);
      this.viewedImage.set(null);
    }
    this.includeImage.set(false);
    this.checked.set(false);
  }
  protected async preview(message: EvidenceMessage) {
    if (this.saving() || !message.imageId) return;
    const ticketId = this.ticketId();
    this.saving.set('image');
    this.viewedImage.set(null);
    this.includeImage.set(false);
    try {
      const result = await this.api.request('evidence_image', { ticketId, messageId: message.id });
      if (this.ticketId() === ticketId)
        this.image.set({ id: message.id, src: safeEvidenceImage(result.image) });
    } catch (error) {
      this.toast.error('Anhang konnte nicht geöffnet werden.', requestError(error));
    } finally {
      this.saving.set(null);
    }
  }
  protected imageFailed() {
    this.image.set(null);
    this.viewedImage.set(null);
    this.includeImage.set(false);
    this.toast.error('Der Anhang konnte nicht angezeigt werden.');
  }
  protected async save() {
    const ticket = this.data(),
      message = this.selected();
    if (!ticket || this.saving() || this.ticketId() !== ticket.id) return;
    const scope = { ticketId: ticket.id, version: ticket.version };
    try {
      if (message) {
        const change = this.candidate?.change;
        if (!change) return;
        this.saving.set('archive');
        await this.api.request('archive', {
          ...scope,
          messageId: message.id,
          ...change,
        });
        this.toast.success('Nachweis im Pflichtarchiv gespeichert.');
        this.reload();
      } else {
        if (!this.checked()) return;
        this.saving.set('classify');
        await this.api.request('classify', scope);
        this.toast.success('Ticket FB-' + ticket.id + ' geprüft.');
        this.reviewed.emit();
      }
    } catch (error) {
      this.toast.error('Prüfung konnte nicht gespeichert werden.', requestError(error));
      this.reload();
    } finally {
      this.saving.set(null);
    }
  }
}
