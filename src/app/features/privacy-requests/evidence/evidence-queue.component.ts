import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { PrivacyRequestService, privacyReadKey } from '../privacy-request.service';
import { PrivacyListComponent } from '../privacy-list.component';
import { PrivacyPages } from '../privacy-pages';
import { PrivacyCaseLink } from '../privacy-case-link';
import { positiveId, type PendingTicket } from '../privacy-contracts';
import { TicketEvidenceComponent } from './ticket-evidence.component';

@Component({
  selector: 'app-evidence-queue',
  imports: [
    DatePipe,
    ButtonComponent,
    TextFieldComponent,
    PrivacyListComponent,
    TicketEvidenceComponent,
  ],
  templateUrl: './evidence-queue.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid min-w-0 gap-4' },
})
export class EvidenceQueueComponent {
  private readonly api = inject(PrivacyRequestService);
  protected readonly request = new PrivacyCaseLink();
  protected readonly input = signal('');
  protected readonly target = signal<number | null>(null);
  protected readonly ticketId = signal<number | null>(null);
  protected readonly invalid = computed(() => !!this.input().trim() && !this.parsed());
  private readonly parsed = computed(() => positiveId(this.input().trim().replace(/^FB-/i, '')));
  protected readonly list = new PrivacyPages<PendingTicket>(
    async (offset) => {
      const ticketId = this.ticketId();
      const request = await this.request.load();
      return this.api.request('tickets', {
        offset,
        ...(ticketId ? { ticketId } : {}),
        ...(request ? { subjectId: request.subjectId } : {}),
      });
    },
    computed(() => [this.ticketId(), this.request.id()]),
    this.request.linked() ? undefined : privacyReadKey('tickets'),
  );
  protected search() {
    if (!this.invalid()) this.ticketId.set(this.parsed());
  }
  protected clear() {
    this.input.set('');
    this.ticketId.set(null);
  }
  protected reviewed() {
    this.target.set(null);
    this.api.refresh();
  }
}
