import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../shared/components/confirm-dialog/confirm-dialog.service';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { PrivacyRequestService, privacyReadKey, requestError } from '../privacy-request.service';
import type { DeletionMonitor, PendingReview } from '../privacy-contracts';

@Component({
  selector: 'app-deletion-monitor',
  imports: [DatePipe, BadgeComponent, ButtonComponent, CardComponent, LoadingIndicatorComponent],
  templateUrl: './deletion-monitor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid min-w-0 gap-4' },
})
export class DeletionMonitorComponent {
  protected readonly api = inject(PrivacyRequestService);
  private readonly prepared = inject(PreparedReadService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  protected readonly busy = signal<number | null>(null);
  protected readonly data = signal<DeletionMonitor | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly pending = signal(false);
  constructor() {
    effect((cleanup) => {
      this.api.revision();
      const key = privacyReadKey('monitor');
      const prepared = this.prepared.take<DeletionMonitor>(key);
      this.pending.set(!prepared);
      this.error.set(null);
      if (prepared) {
        this.data.set(prepared.value);
        return;
      }
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.prepared
        .read(key, () => this.api.request('monitor', {}))
        .then((value) => {
          if (!stale) this.data.set(value);
        })
        .catch((error) => {
          if (!stale) {
            this.data.set(null);
            this.error.set(requestError(error));
          }
        })
        .finally(() => {
          if (!stale) this.pending.set(false);
        });
    });
  }
  protected async review(item: PendingReview) {
    if (this.busy() || this.pending()) return;
    this.busy.set(item.id);
    try {
      const accepted = await this.confirm.frage({
        titel: 'Prüfung für M-' + item.id + ' bestätigen?',
        text:
          item.kind === 'open'
            ? 'Die Bearbeitung ist weiterhin offen. Die Belege werden für die Prüfung benötigt.'
            : 'Die Chatsperre ist nach erneuter Prüfung weiterhin erforderlich.',
        bestaetigenText: 'Prüfung bestätigen',
      });
      if (!accepted || this.destroy.destroyed) return;
      await this.api.request('review', {
        id: item.id,
        basis: item.kind === 'open' ? 'pending' : 'necessary',
      });
      this.toast.success('Prüfung für M-' + item.id + ' dokumentiert.');
      this.api.refresh();
    } catch (error) {
      this.toast.error('Prüfung konnte nicht bestätigt werden.', requestError(error));
    } finally {
      this.busy.set(null);
    }
  }
}
