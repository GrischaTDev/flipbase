import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  DestroyRef,
  ElementRef,
  viewChild,
} from '@angular/core';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import {
  LucideActivity,
  LucideArchive,
  LucideArrowRightLeft,
  LucideChevronRight,
  LucideCircleDashed,
  LucideDynamicIcon,
  LucideHistory,
  LucideLock,
  LucideNetwork,
  LucidePause,
  LucidePlay,
  LucidePlus,
  LucideRefreshCw,
  LucideShieldAlert,
} from '@lucide/angular';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { requestedLoading } from '../../../../core/utils/requested-loading';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSearchInputComponent } from '../../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { CustomerCloudAccountsService } from '../../services/customer-cloud-accounts.service';
import type { PlatformUser } from '../../models/platform-user.model';
import { PLATFORM_USERS_KEY, PROXY_INVENTORY_KEY } from '../../services/platform-page-reads';
import { PlatformUserService } from '../../services/platform-user.service';

interface Account {
  id: string;
  name: string;
  status: 'connected' | 'banned' | 'pending' | 'moving';
  movable: boolean;
}
interface ProxyIp {
  id: number;
  owner: string | null;
  capacity: number;
  address: string | null;
  created: string;
  expires: string;
  paidUntil: string | null;
  tariffCents?: number | null;
  enabled: boolean;
  retired: boolean;
  managed: boolean;
  busy: boolean;
  renewal: boolean | null;
  accounts: Account[];
}
export interface ProxyCostSummary {
  activeContracts: number;
  renewingContracts: number;
  totalCents: number | null;
  nextRenewalCents: number | null;
  incomplete: boolean;
}
const actions = {
  buy: 'IP buchen',
  replace: 'IP austauschen',
  move: 'Konto verschieben',
  disable: 'Deaktivieren',
  enable: 'Aktivieren',
  retire: 'Ausmustern',
};
type Action = keyof typeof actions;
const states = {
  submitting: 'Zahlung ungeklärt',
  ordered: 'In Bereitstellung',
  moving: 'Umzug läuft',
  done: 'Abgeschlossen',
  failed: 'Fehlgeschlagen',
};
interface Change {
  id: number;
  actor: string;
  created: string;
  owner: string | null;
  source: number | null;
  target: number | null;
  action: Action;
  state: keyof typeof states;
  price: number | null;
  setup: string | null;
}
interface Inventory {
  ips: ProxyIp[];
  history: Change[];
  canBuy: boolean;
  canManage: boolean;
  costs?: ProxyCostSummary | null;
}
interface Dialog {
  action: Action | 'history';
  ip?: ProxyIp;
  account?: Account;
}
const statusLabels = {
  active: 'Aktiv',
  free: 'Unbelegt',
  disabled: 'Deaktiviert',
  retired: 'Ausgemustert',
  expired: 'Abgelaufen',
  banned: 'Gesperrte Konten',
};
function status(ip: ProxyIp) {
  if (ip.retired) return 'retired';
  if (Date.parse(ip.expires) <= Date.now()) return 'expired';
  if (!ip.enabled) return 'disabled';
  return ip.accounts.length ? 'active' : 'free';
}
const banned = (ip: ProxyIp) => ip.accounts.filter((a) => a.status === 'banned').length;
const available = (ip: ProxyIp) =>
  ip.enabled &&
  !ip.busy &&
  ip.managed &&
  ip.address &&
  !!ip.owner &&
  !ip.retired &&
  Date.parse(ip.expires) > Date.now();
const messages: Record<string, string> = {
  quote: 'Für diesen Tarif ist kein gültiger Preis verfügbar.',
  changed: 'Der Preis oder die Belegung hat sich geändert. Bitte erneut prüfen.',
  rejected: 'IPRoyal hat die Zahlung abgelehnt.',
  uncertain: 'Zahlung ungeklärt. Vor einer weiteren Buchung den Auftrag bei IPRoyal prüfen.',
};

@Component({
  selector: 'app-proxy-admin',
  templateUrl: './proxy-admin.component.html',
  styleUrl: './proxy-admin.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CurrencyPipe,
    DatePipe,
    NgTemplateOutlet,
    LucideDynamicIcon,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    CustomCheckboxComponent,
    ModalShellComponent,
    PageHeaderComponent,
  ],
  providers: [CustomerCloudAccountsService],
})
export class ProxyAdminComponent {
  private readonly service = inject(CustomerCloudAccountsService);
  private readonly directory = inject(PlatformUserService);
  private readonly prepared = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  private readonly abort = new AbortController();
  private readonly detail = viewChild<ElementRef<HTMLElement>>('detail');
  private readonly inventory = viewChild<ElementRef<HTMLElement>>('inventory');
  private timer?: ReturnType<typeof setTimeout>;
  readonly icons = {
    history: LucideHistory,
    plus: LucidePlus,
    refresh: LucideRefreshCw,
    swap: LucideArrowRightLeft,
    pause: LucidePause,
    play: LucidePlay,
    archive: LucideArchive,
    lock: LucideLock,
    next: LucideChevronRight,
    alert: LucideShieldAlert,
  };
  readonly actions = actions;
  readonly states = states;
  readonly labels = statusLabels;
  readonly status = status;
  readonly banned = banned;
  readonly accounts = {
    connected: 'Verbunden',
    banned: 'Gesperrt',
    pending: 'In Einrichtung',
    moving: 'Umzug läuft',
  };
  readonly data = signal<Inventory>({
    ips: [],
    history: [],
    canBuy: false,
    canManage: false,
    costs: null,
  });
  readonly customers = signal<{ label: string; value: string }[]>([]);
  readonly customer = signal<string | null>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('customer') ?? '',
  );
  readonly query = signal('');
  readonly filter = signal<string | null>('');
  readonly selected = signal<number | null>(null);
  readonly loading = signal(false);
  readonly loaded = signal(false);
  readonly refreshing = requestedLoading(this.loading);
  readonly error = signal(false);
  readonly dialog = signal<Dialog | null>(null);
  readonly choice = signal<string | null>(null);
  readonly confirmed = signal(false);
  readonly saving = signal(false);
  readonly price = signal<number | null>(null);
  readonly failure = signal('');
  readonly statuses = [
    { label: 'Alle Status', value: '' },
    ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
  ];
  readonly filters = computed(() => [{ label: 'Alle Kunden', value: '' }, ...this.customers()]);
  readonly subset = computed(() =>
    this.data().ips.filter((ip) => !this.customer() || ip.owner === this.customer()),
  );
  readonly metrics = computed(() => {
    const ips = this.subset();
    return [
      {
        key: '',
        label: 'Proxy-IPs gesamt',
        value: ips.length,
        icon: LucideNetwork,
        color: 'bg-fb-badge-info text-fb-badge-on-info',
      },
      {
        key: 'active',
        label: 'Aktive IPs',
        value: ips.filter((i) => status(i) === 'active').length,
        icon: LucideActivity,
        color: 'bg-fb-badge-success text-fb-badge-on-success',
      },
      {
        key: 'free',
        label: 'Unbelegte IPs',
        value: ips.filter((i) => status(i) === 'free').length,
        icon: LucideCircleDashed,
        color: 'bg-fb-badge-neutral text-fb-badge-on-neutral',
      },
      {
        key: 'banned',
        label: 'Gesperrte Konten',
        value: ips.reduce((n, i) => n + banned(i), 0),
        icon: LucideShieldAlert,
        color: 'bg-fb-badge-critical text-fb-badge-on-critical',
      },
    ];
  });
  readonly visible = computed(() =>
    this.subset().filter((ip) => {
      const f = this.filter();
      return (
        (!f || (f === 'banned' ? banned(ip) > 0 : f === status(ip))) &&
        ['IP #' + ip.id, ip.address, this.name(ip.owner), ...ip.accounts.map((a) => a.name)]
          .join(' ')
          .toLowerCase()
          .includes(this.query().trim().toLowerCase())
      );
    }),
  );
  readonly current = computed(
    () => this.visible().find((ip) => ip.id === this.selected()) ?? this.visible()[0],
  );
  readonly history = computed(() =>
    this.data().history.filter((e) => {
      const ip = this.dialog()?.ip;
      return !ip || ip.id === e.source || ip.id === e.target;
    }),
  );
  readonly options = computed(() => {
    const d = this.dialog(),
      ip = d?.ip;
    if (!ip || d.action !== 'move') return [];
    const others = this.data().ips.filter(
      (i) => i.id !== ip.id && i.owner === ip.owner && available(i),
    );
    if (d.account)
      return others
        .filter((i) => i.accounts.length < i.capacity)
        .map((i) => ({
          value: String(i.id),
          label:
            'IP #' + i.id + ' · ' + i.address + ' · ' + (i.capacity - i.accounts.length) + ' frei',
          source: ip.id,
          target: i.id,
          setup: d.account!.id,
        }));
    return others.flatMap((i) =>
      i.accounts
        .filter((a) => a.movable)
        .map((a) => ({
          value: a.id,
          label: a.name + ' · IP #' + i.id,
          source: i.id,
          target: ip.id,
          setup: a.id,
        })),
    );
  });
  readonly move = computed(() => this.options().find((o) => o.value === this.choice()));
  readonly valid = computed(() => {
    const d = this.dialog();
    return (
      !!d &&
      d.action !== 'history' &&
      !this.saving() &&
      !this.failure() &&
      this.confirmed() &&
      (d.action !== 'move' || !!this.move()) &&
      (d.action !== 'buy' || this.customers().some((c) => c.value === this.choice())) &&
      (!['buy', 'replace'].includes(d.action) || !!this.price())
    );
  });
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.abort.abort();
    });
    void this.load();
  }
  name(id: string | null) {
    return id
      ? (this.customers().find((c) => c.value === id)?.label ?? 'Ehemaliger Kunde')
      : 'Nicht zugewiesen';
  }
  accountName(id: string | null) {
    return this.data()
      .ips.flatMap((i) => i.accounts)
      .find((a) => a.id === id)?.name;
  }
  usd(cents: number) {
    return (cents / 100).toFixed(2).replace('.', ',') + ' USD';
  }
  canChange(ip: ProxyIp) {
    return (
      this.data().canManage && ip.managed && !ip.busy && !ip.retired && status(ip) !== 'expired'
    );
  }
  canReplace(ip: ProxyIp) {
    return this.data().canBuy && available(ip) && ip.accounts.every((a) => a.movable);
  }
  canMove(ip: ProxyIp) {
    return this.data().canManage && available(ip);
  }
  reset() {
    this.customer.set('');
    this.filter.set('');
    this.query.set('');
  }
  select(id: number) {
    this.selected.set(id);
    if (window.innerWidth < 1200) this.detail()?.nativeElement.focus();
  }
  back() {
    this.inventory()?.nativeElement.focus();
  }
  refresh() {
    void this.load();
    this.refreshing.start();
  }
  async load() {
    if (this.loading()) return;
    clearTimeout(this.timer);
    const opening = !this.loaded();
    if (opening) {
      const users = this.prepared.take<readonly PlatformUser[]>(PLATFORM_USERS_KEY);
      if (users) this.showCustomers(users.value);
      const inventory = this.customers().length
        ? this.prepared.take<Inventory>(PROXY_INVENTORY_KEY)
        : null;
      if (inventory) {
        this.showInventory(inventory.value);
        return;
      }
    }
    this.loading.set(true);
    try {
      if (!this.customers().length)
        this.showCustomers(
          await this.prepared.read(PLATFORM_USERS_KEY, () => this.directory.list()),
        );
      const read = () => this.service.proxy<Inventory>({ action: 'list' }, this.abort.signal);
      this.showInventory(await (opening ? this.prepared.read(PROXY_INVENTORY_KEY, read) : read()));
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }
  private showCustomers(users: readonly PlatformUser[]) {
    this.customers.set(
      users
        .filter((user) => user.workspaceId)
        .map((user) => ({ value: user.userId, label: user.fullName || user.email }))
        .sort((a, b) => a.label.localeCompare(b.label, 'de')),
    );
  }
  private showInventory(inventory: Inventory) {
    this.data.set(inventory);
    this.loaded.set(true);
    this.error.set(false);
    if (
      !this.abort.signal.aborted &&
      inventory.history.some((h) => h.state === 'ordered' || h.state === 'moving')
    )
      this.timer = setTimeout(() => void this.load(), 8000);
  }
  async open(action: Dialog['action'], ip?: ProxyIp, account?: Account) {
    const dialog = { action, ip, account };
    this.choice.set(action === 'buy' ? this.customer() || null : null);
    this.confirmed.set(false);
    this.failure.set('');
    this.price.set(null);
    this.dialog.set(dialog);
    if (action === 'buy' || action === 'replace') {
      try {
        const offer = await this.service.proxy<{ price?: number }>(
          { action: 'quote' },
          this.abort.signal,
        );
        if (this.dialog() !== dialog) return;
        if (!offer.price) throw new Error();
        this.price.set(offer.price);
      } catch {
        if (this.dialog() === dialog) this.failure.set(messages['quote']);
      }
    }
  }
  async submit() {
    const d = this.dialog();
    if (!this.valid() || !d || d.action === 'history') return;
    this.saving.set(true);
    const { action, ip } = d,
      move = this.move();
    try {
      const result = await this.service.proxy<{ error?: string; pending?: boolean }>(
        {
          action,
          requestId: crypto.randomUUID(),
          owner: ip ? ip.owner : this.choice(),
          source: move?.source ?? ip?.id,
          target: move?.target,
          setup: move?.setup,
          setups: action === 'replace' ? ip?.accounts.map((a) => a.id).sort() : undefined,
          price: this.price() ?? undefined,
        },
        this.abort.signal,
      );
      if (result.error) {
        this.failure.set(messages[result.error] ?? 'Aktion nicht verfügbar.');
        return;
      }
      this.dialog.set(null);
      this.toast.success(
        result.pending ? 'Auftrag erfasst. Status im Verlauf.' : 'IP-Status aktualisiert.',
      );
      if (move) this.selected.set(move.target);
    } catch {
      this.failure.set(
        'Auftrag nicht bestätigt. Bitte zuerst den Verlauf und die Belegung prüfen.',
      );
    } finally {
      this.saving.set(false);
      void this.load();
    }
  }
}
