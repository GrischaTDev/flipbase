import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideArrowRight, LucideChevronRight, LucideSettings } from '@lucide/angular';
import type { DashboardSaleRow } from '../../../../core/models/flipbase.models';
import { AuthService } from '../../../../core/services/auth.service';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../../../core/services/marketplace-settings.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import {
  BadgeComponent,
  type BadgeTone,
} from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { MarketplacePlatformIdentityComponent } from '../../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { SegmentedTabsComponent } from '../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { marketplacePlatformLabel } from '../../../../shared/models/marketplace-platform';
import type { MarketplaceOverviewAccount } from '../../../marketplaces/models/marketplace-overview.models';
import {
  MarketplaceOverviewStore,
  type MarketplaceOverviewPlatformState,
} from '../../../marketplaces/services/marketplace-overview.store';

const platforms = ['vinted', 'ebay', 'kleinanzeigen'] as const;
const connections: Record<MarketplaceId, string> = {
  vinted: '/marketplaces/vinted/accounts',
  ebay: '/marketplaces/ebay/connection',
  kleinanzeigen: '/marketplaces/kleinanzeigen/connection',
};

@Component({
  selector: 'app-dashboard-marketplaces',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CurrencyPipe,
    CustomSelectComponent,
    DatePipe,
    MarketplacePlatformIdentityComponent,
    ModalShellComponent,
    SegmentedTabsComponent,
  ],

  templateUrl: './dashboard-marketplaces.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 min-w-0', '[class.hidden]': '!enabled().length' },
})
export class DashboardMarketplacesComponent {
  private readonly injector = inject(Injector);
  private readonly tabHost = viewChild<SegmentedTabsComponent, ElementRef<HTMLElement>>(
    SegmentedTabsComponent,
    { read: ElementRef },
  );
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(MarketplaceSettingsService);
  protected readonly store = inject(MarketplaceOverviewStore);
  private readonly userId = computed(() => this.auth.currentUser()?.id);
  private readonly workspaceId = computed(() => {
    const current = this.workspace.currentWorkspace();
    return current && !current.archived_at ? current.id : undefined;
  });
  protected readonly enabled = computed(() =>
    this.settings.ready()
      ? platforms.filter((platform) => this.settings.isMarketplaceEnabled(platform))
      : [],
  );
  readonly rows = input<readonly DashboardSaleRow[]>([]);
  protected readonly cards = computed(() => {
    const loaded = this.store.platforms();
    return this.enabled().map((platform) => {
      const group = loaded.find((item) => item.platform === platform) ?? {
        platform,
        accounts: [],
        loading: true,
        error: null,
      };
      const revenue =
        this.rows().reduce(
          (sum, row) =>
            row.platform.toLowerCase() === platform ? sum + Math.round(row.revenue * 100) : sum,
          0,
        ) / 100;
      return { ...group, ...this.summarize(group), revenue };
    });
  });
  protected readonly choice = linkedSignal<MarketplaceId | null>(() => {
    this.workspaceId();
    this.userId();
    this.enabled();
    return null;
  });
  protected readonly current = computed(() =>
    this.cards().find((card) => card.platform === this.choice()),
  );
  protected readonly view = signal('accounts');
  protected readonly selectedAccount = signal<string | null>(null);
  protected readonly listingAccounts = computed(() =>
    (this.current()?.accounts ?? []).filter((account) => this.isConnected(account)),
  );
  protected readonly accountOptions = computed(() =>
    this.listingAccounts().map((account) => ({
      value: account.connectionId,
      label: account.displayName,
    })),
  );
  protected readonly listingAccount = computed(
    () =>
      this.listingAccounts().find((account) => account.connectionId === this.selectedAccount()) ??
      this.listingAccounts()[0],
  );
  protected readonly tabs = [
    { value: 'accounts', label: 'Konten' },
    { value: 'listings', label: 'Inserate' },
  ];
  protected readonly platformLabel = marketplacePlatformLabel;
  protected readonly connections = connections;
  protected readonly detailsIcon = LucideChevronRight;
  protected readonly settingsIcon = LucideSettings;
  protected readonly openIcon = LucideArrowRight;

  constructor() {
    effect(() => {
      const workspaceId = this.workspaceId(),
        platforms = this.enabled();
      if (workspaceId && this.userId() && platforms.length)
        untracked(() => void this.store.load(workspaceId, platforms));
    });
    effect(() => {
      const account = this.listingAccount();
      if (this.view() !== 'listings' || !account) return;
      untracked(() => {
        if (!this.store.section(account)?.expanded) void this.store.expand(account);
      });
    });
  }

  protected open(platform: MarketplaceId) {
    this.view.set('accounts');
    this.selectedAccount.set(null);
    this.choice.set(platform);
  }

  protected showListings(account: MarketplaceOverviewAccount) {
    this.selectedAccount.set(account.connectionId);
    this.view.set('listings');
    afterNextRender(
      () =>
        this.tabHost()?.nativeElement.querySelector<HTMLElement>('[aria-selected="true"]')?.focus(),
      { injector: this.injector },
    );
  }

  protected isConnected(account: MarketplaceOverviewAccount) {
    return (
      account.status === 'connected' &&
      !account.accountBanned &&
      account.connectionStatus?.tone !== 'caution'
    );
  }

  protected accountLabel(account: MarketplaceOverviewAccount) {
    if (account.accountBanned) return 'Konto gesperrt';
    return (
      account.connectionStatus?.label ??
      (this.isConnected(account) ? 'Verbunden' : 'Verbindung prüfen')
    );
  }

  private summarize(group: MarketplaceOverviewPlatformState): {
    status: string;
    tone: BadgeTone;
    listingCount: number | null;
    countLabel: string;
  } {
    const { accounts, loading, error } = group;
    const completeActive =
      accounts.length > 0 && accounts.every((account) => account.activeCount !== null);
    const completeSaved =
      accounts.length > 0 && accounts.every((account) => account.listingCount !== null);
    const listingCount =
      completeActive || completeSaved
        ? accounts.reduce(
            (count, account) =>
              count + (completeActive ? account.activeCount! : account.listingCount!),
            0,
          )
        : null;
    const countLabel = completeActive
      ? listingCount === 1
        ? 'aktives Inserat'
        : 'aktive Inserate'
      : listingCount === 1
        ? 'gespeichertes Inserat'
        : 'gespeicherte Inserate';
    if (loading) return { status: 'Wird geladen …', tone: 'neutral', listingCount, countLabel };
    if (error) return { status: 'Nicht verfügbar', tone: 'info', listingCount, countLabel };
    if (!accounts.length)
      return { status: 'Kein Konto', tone: 'neutral', listingCount, countLabel };
    if (accounts.some((account) => !this.isConnected(account)))
      return { status: 'Verbindung prüfen', tone: 'info', listingCount, countLabel };
    return { status: 'Verbunden', tone: 'success', listingCount, countLabel };
  }
}
