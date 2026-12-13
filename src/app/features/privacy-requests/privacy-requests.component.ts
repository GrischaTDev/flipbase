import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  LucideArchive,
  LucideClock,
  LucideInbox,
  LucidePlus,
  LucideRefreshCw,
  LucideShieldCheck,
  LucideTicket,
} from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { RouteTabsComponent } from '../../shared/components/route-tabs/route-tabs.component';
import { PrivacyRequestService } from './privacy-request.service';
import { PrivacyInboxComponent } from './inbox/privacy-inbox.component';
import { EvidenceQueueComponent } from './evidence/evidence-queue.component';
import { PrivacyArchiveComponent } from './evidence/privacy-archive.component';
import { PrivacyHoldsComponent } from './retention/privacy-holds.component';
import { DeletionMonitorComponent } from './retention/deletion-monitor.component';

@Component({
  selector: 'app-privacy-requests',
  imports: [
    ButtonComponent,
    PageHeaderComponent,
    RouteTabsComponent,
    PrivacyInboxComponent,
    EvidenceQueueComponent,
    PrivacyArchiveComponent,
    PrivacyHoldsComponent,
    DeletionMonitorComponent,
  ],
  providers: [PrivacyRequestService],
  templateUrl: './privacy-requests.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block min-w-0 text-[13px] text-fb-text-primary',
    '[class.bg-fb-background]': '!api.admin',
    '[class.min-h-dvh]': '!api.admin',
    '[class.p-4]': '!api.admin',
  },
})
export class PrivacyRequestsComponent {
  protected readonly api = inject(PrivacyRequestService);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  protected readonly back =
    this.route.snapshot.queryParamMap.get('from') === 'expired' ? '/beta-ended' : '/settings/legal';
  protected readonly plus = LucidePlus;
  protected readonly refresh = LucideRefreshCw;
  protected readonly tabs = [
    { id: 'inbox', label: 'Anfragen', path: '/admin/privacy', icon: LucideInbox },
    { id: 'evidence', label: 'Ticketprüfung', path: '/admin/privacy/evidence', icon: LucideTicket },
    {
      id: 'archives',
      label: 'Pflichtarchiv',
      path: '/admin/privacy/archives',
      icon: LucideArchive,
    },
    { id: 'holds', label: 'Löschsperren', path: '/admin/privacy/holds', icon: LucideShieldCheck },
    { id: 'monitor', label: 'Löschlauf', path: '/admin/privacy/monitor', icon: LucideClock },
  ];
  protected readonly section = computed(() =>
    this.api.admin
      ? (this.tabs.find((tab) => tab.id === this.params().get('section'))?.id ?? 'inbox')
      : 'inbox',
  );
  protected readonly creating = signal(false);
  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterRenderEffect(() => {
      if (!this.api.admin || !this.api.allowed()) return;
      this.section();
      host.nativeElement
        .querySelector<HTMLElement>('app-route-tabs [aria-current="page"]')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
  }
}
