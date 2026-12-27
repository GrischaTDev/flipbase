import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, model, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { PrivacyRequestService, privacyReadKey } from '../privacy-request.service';
import { PrivacyPages } from '../privacy-pages';
import { PrivacyListComponent } from '../privacy-list.component';
import { positiveId, rights, statuses, type PrivacyCase } from '../privacy-contracts';
import { CreateRequestComponent } from './create-request.component';
import { PrivacyCaseComponent } from './privacy-case.component';

@Component({
  selector: 'app-privacy-inbox',
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    CustomSelectComponent,
    PrivacyListComponent,
    CreateRequestComponent,
    PrivacyCaseComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './privacy-inbox.component.html',
  host: { class: 'grid min-w-0 gap-3' },
})
export class PrivacyInboxComponent {
  readonly creating = model(false);
  protected readonly api = inject(PrivacyRequestService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly target = computed(() => positiveId(this.params().get('target')));
  protected readonly filters = [
    { value: 'open', label: 'Offene Anfragen' },
    { value: 'closed', label: 'Abgeschlossen' },
  ];
  protected readonly filter = signal('open');
  protected readonly rights = rights;
  protected readonly statuses = statuses;
  protected readonly list = new PrivacyPages<PrivacyCase>(
    (offset) =>
      this.api.request('list', {
        admin: this.api.admin,
        closed: this.filter() === 'closed',
        offset,
      }),
    this.filter,
    privacyReadKey('list', this.api.admin),
  );
  protected open(target: number | null) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { target },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  protected created(id: number) {
    this.creating.set(false);
    this.filter.set('open');
    this.list.offset.set(0);
    this.api.refresh();
    this.open(id);
  }
  protected completed() {
    this.filter.set('closed');
    this.list.offset.set(0);
    this.api.refresh();
  }
}
