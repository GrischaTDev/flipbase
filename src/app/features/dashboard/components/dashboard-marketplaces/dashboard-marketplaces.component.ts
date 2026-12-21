import { CurrencyPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { LucideChevronRight, LucideSettings, LucideCircleAlert } from '@lucide/angular';
import type { DashboardSaleRow, DashboardRange } from '../../../../core/models/flipbase.models';
import { AuthService } from '../../../../core/services/auth.service';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../../../core/services/marketplace-settings.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { MarketplacePlatformIdentityComponent } from '../../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { marketplacePlatformLabel } from '../../../../shared/models/marketplace-platform';
import { MarketplaceOverviewStore } from '../../../marketplaces/services/marketplace-overview.store';
const platforms = ['vinted', 'ebay', 'kleinanzeigen'] as const;
const connections: Record<MarketplaceId, string> = {
  vinted: '/marketplaces/vinted/accounts',
  ebay: '/marketplaces/ebay/connection',
  kleinanzeigen: '/marketplaces/kleinanzeigen/connection',
};

@Component({
  selector: 'app-dashboard-marketplaces',
  imports: [ButtonComponent, CurrencyPipe, MarketplacePlatformIdentityComponent],
  templateUrl: './dashboard-marketplaces.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-1 min-w-0' },
})
export class DashboardMarketplacesComponent {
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

  readonly rows = input.required<readonly DashboardSaleRow[] | null>();
  readonly range = input.required<DashboardRange>();
  readonly filter = input.required<string>();
  readonly period = computed(() => {
    const today = new Date();
    return {
      today: 'Heute',
      last_7_days: 'Letzte 7 Tage',
      month: today.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }),
      year: String(today.getFullYear()),
    }[this.range()];
  });
  readonly sales = computed(() => {
    const groups = new Map<string, { count: number; cents: number }>();
    for (const row of this.rows() ?? []) {
      const key = row.platform.toLowerCase();
      const group = groups.get(key) ?? { count: 0, cents: 0 };
      group.count++;
      group.cents += Math.round(row.revenue * 100);
      groups.set(key, group);
    }
    return groups;
  });
  readonly revenue = computed(
    () => Array.from(this.sales().values()).reduce((sum, g) => sum + g.cents, 0) / 100,
  );
  readonly cards = computed(() => {
    const enabled = this.enabled();
    const cards = enabled
      .filter((platform) => this.filter() === 'all' || this.filter() === platform)
      .map((platform) => {
        const sales = this.sales().get(platform);
        const group = this.store.platforms().find((g) => g.platform === platform);
        const connect = !sales && group && !group.loading && !group.error && !group.accounts.length;
        return {
          platform,
          label: marketplacePlatformLabel(platform),
          count: sales?.count ?? 0,
          cents: sales?.cents ?? 0,
          link: connect ? connections[platform] : '/sales',
          params: connect ? null : { platform, range: this.range() },
        };
      });
    const other = Array.from(this.sales()).filter(([key]) => !enabled.some((p) => p === key));
    return [
      ...cards,
      ...(other.length
        ? [
            {
              platform: 'other',
              label: 'Weitere Verkäufe',
              count: other.reduce((sum, [, g]) => sum + g.count, 0),
              cents: other.reduce((sum, [, g]) => sum + g.cents, 0),
              link: '/sales',
              params: { range: this.range(), channels: other.map(([key]) => key) },
            },
          ]
        : []),
    ];
  });
  readonly issues = computed(() =>
    this.store.platforms().flatMap((group) => {
      if (group.loading || !this.enabled().includes(group.platform)) return [];
      const affected = group.accounts.filter(
        (a) =>
          a.accountBanned ||
          a.status !== 'connected' ||
          a.connectionStatus?.tone === 'caution' ||
          a.error,
      );
      if (!group.error && !affected.length) return [];
      const account = affected[0];
      const reason = group.error
        ? 'Konten nicht abrufbar'
        : affected.length > 1
          ? affected.length + ' von ' + group.accounts.length + ' Konten prüfen'
          : account.displayName +
            ' · ' +
            (account.accountBanned
              ? 'Gesperrt'
              : account.status === 'paused'
                ? 'Pausiert'
                : account.connectionStatus?.tone === 'caution'
                  ? account.connectionStatus.label
                  : account.error
                    ? 'Daten nicht abrufbar'
                    : 'Nicht verbunden');
      return [
        {
          platform: group.platform,
          label: marketplacePlatformLabel(group.platform),
          reason,
          link: connections[group.platform],
        },
      ];
    }),
  );
  readonly detailsIcon = LucideChevronRight;
  readonly settingsIcon = LucideSettings;
  readonly issueIcon = LucideCircleAlert;
  constructor() {
    effect(() => {
      const workspaceId = this.workspaceId(),
        platforms = this.enabled();
      if (workspaceId && this.userId() && platforms.length)
        untracked(() => void this.store.load(workspaceId, platforms));
    });
  }
}
