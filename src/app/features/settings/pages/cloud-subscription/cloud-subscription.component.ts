import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import {
  CloudSubscriptionService,
  type CloudSubscription,
} from '../../services/cloud-subscription.service';

@Component({
  selector: 'app-cloud-subscription',
  imports: [ButtonComponent, CardComponent, DatePipe, NoticeBannerComponent],
  templateUrl: './cloud-subscription.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CloudSubscriptionComponent {
  readonly workspace = inject(WorkspaceService).currentWorkspace;
  private readonly service = inject(CloudSubscriptionService);
  private readonly checkoutReturn =
    inject(ActivatedRoute).snapshot.queryParamMap.get('checkout') === 'success';
  private readonly refresh = signal(0);
  private readonly result = signal<{ id: string; data: CloudSubscription } | null>(null);
  readonly subscription = computed(() =>
    this.result()?.id === this.workspace()?.id ? this.result()?.data : null,
  );
  readonly busy = signal(false);
  readonly notice = signal('');
  readonly error = signal('');
  readonly reload = () => this.refresh.update((value) => value + 1);

  constructor() {
    effect((onCleanup) => {
      const id = this.workspace()?.id;
      this.refresh();
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      onCleanup(() => {
        active = false;
        clearTimeout(timer);
      });
      this.error.set('');
      this.notice.set('');
      this.busy.set(false);
      if (!id) return;
      const load = async (attempt: number) => {
        try {
          const data = await this.service.status(id);
          if (!active) return;
          this.result.set({ id, data });
          if (this.checkoutReturn && !data.paid && attempt < 8) {
            this.notice.set('Zahlung wird bestätigt …');
            timer = setTimeout(() => void load(attempt + 1), 2000);
          } else
            this.notice.set(
              this.checkoutReturn && !data.paid ? 'Zahlungsbestätigung steht aus.' : '',
            );
        } catch {
          if (active) this.error.set('Das Cloud-Abo konnte nicht geladen werden.');
        }
      };
      untracked(() => void load(0));
    });
  }

  async open(action: 'checkout' | 'portal') {
    const id = this.workspace()?.id;
    if (!id || this.busy() || !this.subscription()?.owner) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const url = await this.service.paymentPage(action, id);
      if (this.workspace()?.id === id) window.location.assign(url);
    } catch {
      if (this.workspace()?.id === id)
        this.error.set('Stripe ist gerade nicht erreichbar. Bitte versuche es erneut.');
    } finally {
      if (this.workspace()?.id === id) this.busy.set(false);
    }
  }
}
