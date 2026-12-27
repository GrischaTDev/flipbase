import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  model,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ConfirmDialogService } from '../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { PrivacyRequestService, privacyReadKey, requestError } from '../privacy-request.service';
import { PrivacyListComponent } from '../privacy-list.component';
import { PrivacyPages } from '../privacy-pages';
import { PrivacyCaseLink } from '../privacy-case-link';
import { holdReasons, holdTargets, positiveId, type PrivacyHold } from '../privacy-contracts';
import { CreateHoldComponent } from './create-hold.component';

@Component({
  selector: 'app-privacy-holds',
  imports: [DatePipe, ButtonComponent, PrivacyListComponent, CreateHoldComponent],
  templateUrl: './privacy-holds.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid min-w-0 gap-3' },
})
export class PrivacyHoldsComponent {
  readonly creating = model(false);
  private readonly api = inject(PrivacyRequestService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly request = new PrivacyCaseLink();
  protected readonly archiveId = () => positiveId(this.params().get('archive'));
  protected readonly list = new PrivacyPages<PrivacyHold>(
    (offset) => this.api.request('holds', { offset }),
    undefined,
    privacyReadKey('holds'),
  );
  protected readonly busy = signal<number | null>(null);
  protected readonly targets = holdTargets;
  protected readonly reasons = holdReasons;
  protected created() {
    this.creating.set(false);
    this.list.offset.set(0);
    this.api.refresh();
  }
  protected async release(entry: PrivacyHold) {
    if (this.busy()) return;
    this.busy.set(entry.id);
    try {
      const accepted = await this.confirm.ask({
        title: 'Löschsperre aufheben?',
        text:
          'Die Sperre für ' +
          holdTargets[entry.kind] +
          ' ' +
          entry.entity +
          ' endet sofort. Fällige Daten können beim nächsten Löschlauf entfernt werden.',
        confirmLabel: 'Sperre aufheben',
        destructive: true,
      });
      if (!accepted || this.destroy.destroyed) return;
      await this.api.request('release', { id: entry.id });
      this.toast.success('Löschsperre aufgehoben.');
      this.api.refresh();
    } catch (error) {
      this.toast.error('Löschsperre konnte nicht aufgehoben werden.', requestError(error));
    } finally {
      this.busy.set(null);
    }
  }
}
