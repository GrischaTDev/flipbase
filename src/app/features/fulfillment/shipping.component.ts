import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import {
  LucideDynamicIcon,
  LucideTruck,
  LucidePrinter,
  LucidePackageCheck,
  LucideClock3,
  LucideCircleAlert,
  LucideRotateCcw,
  LucideChevronRight,
  LucideFileText,
  LucideDownload,
} from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { MerchandiseSummaryComponent } from '../../shared/components/merchandise-summary/merchandise-summary.component';
import { SegmentedTabsComponent } from '../../shared/components/segmented-tabs/segmented-tabs.component';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { CustomCheckboxComponent } from '../../shared/components/custom-checkbox/custom-checkbox.component';
import { DataTableComponent } from '../../shared/components/data-table/data-table.component';
import { MarketplacePlatformIdentityComponent } from '../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ToastService } from '../../shared/components/toast/toast.service';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';

import { DestroyRef, linkedSignal, resource } from '@angular/core';
import { DatePipe } from '@angular/common';
import { LucideSettings, LucideQrCode, LucideRefreshCw } from '@lucide/angular';
import { WorkspaceService } from '../../core/services/workspace.service';
import { FulfillmentService } from '../../core/services/fulfillment.service';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { marketplacePlatformLabel } from '../../shared/models/marketplace-platform';
import { vintedAccountFilterBadge } from '../marketplaces/vinted/accounts/models/marketplace-presentation';
import { ShippingLabelFormatDirective } from '../marketplaces/vinted/sales/components/vinted-shipping-labels/shipping-label-format.directive';
import { ShippingLabelPrintDialogComponent } from '../marketplaces/vinted/sales/components/shipping-label-print-dialog/shipping-label-print-dialog.component';
import { VintedShippingLabelStore } from '../marketplaces/vinted/sales/services/vinted-shipping-label.store';
import {
  vintedShippingLabelTypeLabel,
  type VintedShippingLabel,
} from '../marketplaces/vinted/sales/models/vinted-shipping-label';
import { VintedShippingService } from './vinted-shipping.service';
import { packOrder, type Shipment } from './shipment';
import { FulfillmentComponent } from './fulfillment.component';

@Component({
  selector: 'app-shipping',
  templateUrl: './shipping.component.html',
  styleUrl: './shipping.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ShippingLabelFormatDirective,
    ShippingLabelPrintDialogComponent,
    PageHeaderComponent,
    ButtonComponent,
    MerchandiseSummaryComponent,
    SegmentedTabsComponent,
    CustomSelectComponent,
    CustomCheckboxComponent,
    DataTableComponent,
    MarketplacePlatformIdentityComponent,
    BadgeComponent,
    ModalShellComponent,
    LucideDynamicIcon,
    ProductThumbnailComponent,
    DatePipe,
    FulfillmentComponent,
  ],
})
export class ShippingComponent {
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  readonly workspace = inject(WorkspaceService);
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id);
  private readonly shipping = inject(VintedShippingService);
  private readonly router = inject(Router);
  readonly legacy = inject(FulfillmentService);
  readonly labels = inject(VintedShippingLabelStore);
  readonly pack = signal(false);
  readonly icons = {
    truck: LucideTruck,
    printer: LucidePrinter,
    reset: LucideRotateCcw,
    chevron: LucideChevronRight,
    document: LucideFileText,
    download: LucideDownload,
    clock: LucideClock3,
    refresh: LucideRefreshCw,
    settings: LucideSettings,
    qr: LucideQrCode,
  };
  readonly platform = marketplacePlatformLabel;
  readonly labelType = vintedShippingLabelTypeLabel;
  readonly data = resource({
    params: () => this.workspace.readContext() ?? undefined,
    loader: ({ params }) => this.shipping.list(params.workspaceId),
  });
  readonly confirmed = this.shipping.confirmed;
  readonly items = computed(() => this.confirmed()?.items ?? []);
  readonly connections = computed(() => this.confirmed()?.accounts ?? []);
  readonly orders = computed(() => {
    const id = this.workspaceId();
    const packOrders =
      id && this.legacy.loadedWorkspaceId() === id
        ? this.legacy
            .orders()
            .filter((o) => o.workspace_id === id)
            .map(packOrder)
        : [];
    return [...this.items(), ...packOrders].sort(
      (a, b) =>
        (a.due ?? Infinity) - (b.due ?? Infinity) || Date.parse(b.date) - Date.parse(a.date),
    );
  });
  readonly channels = computed(() => [
    { value: 'all', label: 'Alle Marktplätze' },
    ...Array.from(
      new Set([
        ...this.orders().map((o) => o.platform),
        ...(this.connections().length ? ['vinted'] : []),
      ]),
      (value) => ({ value, label: this.platform(value) }),
    ),
  ]);
  readonly accounts = computed(() => [
    { value: 'all', label: 'Alle Konten' },
    ...this.connections().map((account) => ({
      value: account.id,
      label: account.display_name,
      listBadge: vintedAccountFilterBadge(account.status, account.account_banned),
    })),
  ]);
  readonly methods = [
    { value: 'all', label: 'Alle Arten' },
    { value: 'platform', label: 'Über Marktplatz' },
    { value: 'own', label: 'Eigener Versand' },
    { value: 'pickup', label: 'Abholung' },
  ];
  readonly filters = [
    { value: 'all', label: 'Alle Aufgaben' },
    { value: 'today', label: 'Heute fällig' },
    { value: 'ready', label: 'Versandbereit' },
    { value: 'missing', label: 'Schein fehlt' },
    { value: 'issue', label: 'Zu prüfen' },
  ];
  readonly tabs = [
    { value: 'open', label: 'Offen' },
    { value: 'transit', label: 'Unterwegs' },
    { value: 'done', label: 'Erledigt' },
    { value: 'all', label: 'Alle' },
  ];
  readonly tab = signal('open');
  readonly channel = signal(this.route.snapshot.queryParamMap.get('platform') ?? 'all');
  readonly account = signal('all');
  readonly method = signal('all');
  readonly filter = signal('all');
  readonly search = signal('');
  readonly active = linkedSignal(() => {
    this.workspaceId();
    return '';
  });
  readonly current = computed(() => this.orders().find((o) => o.id === this.active()));
  readonly batch = linkedSignal(() => {
    this.workspaceId();
    return false;
  });
  readonly printingLabels = linkedSignal<readonly VintedShippingLabel[] | null>(() => {
    this.workspaceId();
    return null;
  });
  readonly chosen = signal<string[]>([]);
  readonly busy = signal(false);
  readonly now = signal(Date.now());
  readonly scoped = computed(() =>
    this.orders().filter(
      (o) =>
        (this.channel() === 'all' || o.platform === this.channel()) &&
        (this.account() === 'all' || o.source?.connectionId === this.account()) &&
        (this.method() === 'all' || o.method === this.method()) &&
        [
          o.number,
          o.title,
          o.account,
          o.carrier,
          o.tracking,
          o.recipient,
          this.platform(o.platform),
          o.status,
        ]
          .join(' ')
          .toLowerCase()
          .includes(this.search().trim().toLowerCase()),
    ),
  );
  readonly openOrders = computed(() => this.scoped().filter((o) => o.stage === 'open'));
  readonly metrics = computed(() => [
    {
      label: 'Heute fällig',
      icon: LucideClock3,
      value: this.openOrders().filter((o) => this.today(o)).length,
    },
    {
      label: 'Versandbereit',
      icon: LucidePackageCheck,
      value: this.openOrders().filter((o) => o.status === 'Versandbereit').length,
    },
    {
      label: 'Zu prüfen',
      icon: LucideCircleAlert,
      value: this.scoped().filter((o) => o.issue).length,
    },
    {
      label: 'Unterwegs',
      icon: LucideTruck,
      value: this.scoped().filter((o) => o.stage === 'transit').length,
    },
  ]);
  readonly filtered = computed(() =>
    this.scoped().filter((o) => {
      if (
        this.tab() === 'done'
          ? !['completed', 'delivered', 'cancelled'].includes(o.stage)
          : this.tab() !== 'all' && this.tab() !== o.stage
      )
        return false;
      switch (this.filter()) {
        case 'today':
          return this.today(o);
        case 'ready':
          return o.status === 'Versandbereit';
        case 'missing':
          return o.method !== 'pickup' && !o.label && o.status !== 'Versandbereit';
        case 'issue':
          return !!o.issue;
        default:
          return true;
      }
    }),
  );
  readonly printable = computed(() => this.filtered().filter((o) => !!o.label));
  readonly documents = computed(() =>
    this.printable().flatMap((o) => (o.label && this.chosen().includes(o.id) ? [o.label] : [])),
  );
  readonly modified = computed(
    () =>
      !!this.search() ||
      [this.channel(), this.method(), this.filter(), this.account()].some((v) => v !== 'all'),
  );
  readonly page = linkedSignal(() => {
    this.tab();
    this.search();
    this.channel();
    this.method();
    this.filter();
    this.account();
    return 1;
  });
  readonly visible = computed(() =>
    this.filtered().slice((this.page() - 1) * 25, this.page() * 25),
  );
  readonly amount = computed(() => this.filtered().length);
  constructor() {
    effect(() => {
      if (this.legacy.loadError())
        this.toast.error('Aufträge vom Packtisch konnten nicht geladen werden.');
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      if (params.get('filter') !== 'issue') return;
      this.resetFilters();
      this.tab.set('all');
      this.channel.set('vinted');
      this.filter.set('issue');
      this.active.set('');
      this.data.reload();
    });
    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (!document.hidden && !this.pack() && !this.busy() && !this.data.isLoading())
        this.data.reload();
    }, 30000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  today(o: Shipment) {
    return o.due != null && new Date(o.due).toDateString() === new Date(this.now()).toDateString();
  }
  resetFilters() {
    this.channel.set('all');
    this.account.set('all');
    this.method.set('all');
    this.filter.set('all');
    this.search.set('');
  }
  toggle(id: string, checked: boolean) {
    this.chosen.update((list) => (checked ? [...list, id] : list.filter((i) => i !== id)));
  }
  startBatch() {
    this.chosen.set(this.printable().map((o) => o.id));
    this.batch.set(true);
  }
  action(o: Shipment, format: string) {
    if (o.label) return format === 'QR-Code' ? 'QR-Code' : 'Versandschein';
    if (o.pending || this.labels.requesting().has(o.id)) return 'Wird abgerufen';
    if (o.action) return o.action === 'order' ? 'Schein anfordern' : 'Schein abrufen';
    return o.source ? 'Details' : 'Packtisch';
  }
  async perform(o: Shipment): Promise<void> {
    if (o.label) return this.open(o.label, false);
    if (!o.source) {
      this.active.set('');
      this.pack.set(true);
      return;
    }
    if (!o.action) {
      this.active.set(o.id);
      return;
    }
    await this.labels.request(o.source, o.account);
    this.data.reload();
  }
  async open(file: VintedShippingLabel, download: boolean) {
    if (file.workspaceId !== this.workspaceId()) return;
    try {
      await (download ? this.labels.download(file) : this.labels.open(file));
    } catch {
      this.toast.error('Versandschein konnte nicht geöffnet werden.');
    }
  }
  async chat(item: Shipment) {
    try {
      const conversationId = await this.shipping.chatId(item);
      if (!conversationId || !item.source || this.workspaceId() !== item.source.workspaceId) {
        this.toast.info('Dieser Chat wurde noch nicht synchronisiert.');
        return;
      }
      await this.router.navigate(['/marketplaces/vinted/messages'], {
        queryParams: { connectionId: item.source.connectionId, conversationId },
      });
    } catch {
      this.toast.error('Verkaufschat konnte nicht geladen werden.');
    }
  }
  async refresh() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      this.data.reload();
      if (this.workspaceId()) await this.legacy.loadFromSupabase(this.workspaceId()!);
    } catch {
      this.toast.error('Versandstatus konnte nicht übernommen werden.');
    } finally {
      this.busy.set(false);
    }
  }
  openPrintPreview(labels: readonly VintedShippingLabel[]): void {
    const workspaceId = this.workspaceId();
    const printable = labels.filter((label) => label.workspaceId === workspaceId);
    if (!printable.length) return;
    this.batch.set(false);
    this.printingLabels.set(printable);
  }

  async pdf(print = false) {
    if (!this.documents().length || this.busy()) return;
    this.busy.set(true);
    const viewer = print ? window.open('', '_blank') : null;
    if (viewer) viewer.opener = null;
    try {
      await this.shipping.downloadPdf(this.documents(), viewer);
      this.batch.set(false);
    } catch {
      viewer?.close();
      this.toast.error('Druck-PDF konnte nicht erstellt werden. Bitte öffne die Scheine einzeln.');
    } finally {
      this.busy.set(false);
    }
  }
}
