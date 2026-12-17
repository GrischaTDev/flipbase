import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { rights, statuses, validBody, type PrivacyCase } from '../privacy-contracts';
import { PrivacyRequestService, requestError } from '../privacy-request.service';
import { EraseCommunityComponent } from './erase-community.component';

@Component({
  selector: 'app-privacy-case',
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
    LoadingIndicatorComponent,
    EraseCommunityComponent,
  ],
  templateUrl: './privacy-case.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrivacyCaseComponent {
  readonly caseId = input.required<number>();
  readonly closed = output<void>();
  readonly completed = output<void>();
  protected readonly api = inject(PrivacyRequestService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  protected readonly rights = rights;
  protected readonly statuses = statuses;
  protected readonly data = signal<PrivacyCase | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly erasing = signal(false);
  protected readonly answer = new FormControl('', { nonNullable: true });
  protected readonly valid = validBody;
  private readonly revision = signal(0);
  constructor() {
    effect(() => {
      this.caseId();
      this.answer.reset();
      this.erasing.set(false);
    });
    effect((cleanup) => {
      const id = this.caseId();
      this.revision();
      this.data.set(null);
      this.error.set(null);
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.api
        .request('get', { admin: this.api.admin, id })
        .then((data) => {
          if (stale) return;
          if (data.id !== id) throw new Error('Die Fallnummer stimmt nicht überein.');
          this.data.set(data);
          void this.api.markRead(id);
        })
        .catch((error) => {
          if (!stale) this.error.set(requestError(error));
        });
    });
  }
  protected reload() {
    this.revision.update((value) => value + 1);
  }
  protected erased() {
    this.erasing.set(false);
    this.api.refresh();
    this.reload();
  }
  protected async submit() {
    const row = this.data();
    if (
      !row ||
      !this.api.admin ||
      this.busy() ||
      row.status === 'closed' ||
      row.id !== this.caseId()
    )
      return;
    const answer = this.answer.value.trim();
    if (row.status === 'processing' && !validBody(answer)) return;
    this.busy.set(true);
    try {
      if (row.status === 'open') await this.api.request('process', { id: row.id });
      else await this.api.request('close', { id: row.id, answer });
      if (this.destroy.destroyed || row.id !== this.caseId()) return;
      if (row.status === 'open') this.api.refresh();
      else {
        this.toast.success('Antwort in DS-' + row.id + ' gespeichert.');
        this.completed.emit();
      }
      this.reload();
    } catch (error) {
      this.toast.error('Anfrage konnte nicht aktualisiert werden.', requestError(error));
    } finally {
      this.busy.set(false);
    }
  }
}
