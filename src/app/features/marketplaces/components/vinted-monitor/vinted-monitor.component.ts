import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import {
  LucideActivity,
  LucideShieldCheck,
  LucideTrendingUp,
  LucideDynamicIcon,
} from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { SegmentedTabsComponent } from '../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { VintedModerationComponent } from './vinted-moderation.component';
import { VintedMarketComponent } from './vinted-market.component';
import {
  categories,
  change,
  continuousDays,
  date,
  feedback,
  level,
  levels,
  mean,
  number,
} from './vinted-monitor';
import { snapshot } from './vinted-dsa-snapshot';

@Component({
  selector: 'app-vinted-monitor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vinted-monitor.component.html',
  imports: [
    PageHeaderComponent,
    LucideDynamicIcon,
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    SegmentedTabsComponent,
    VintedModerationComponent,
    VintedMarketComponent,
  ],
})
export class VintedMonitorComponent {
  private readonly monitor = inject(VintedMonitorService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly scope = computed(() => {
    const user = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at
      ? { user, id: workspace.id, admin: this.workspace.canManageMarketplaceAccounts() }
      : undefined;
  });
  readonly tabs = [
    { value: 'platform', label: 'Plattform & Sicherheit' },
    { value: 'market', label: 'Markt & Nachfrage' },
  ];
  readonly tab = signal('platform');
  readonly categories = categories;
  readonly date = date;
  readonly canViewMarket = computed(() => !!this.scope()?.admin);
  readonly period = signal(7);
  readonly market = resource({
    params: () => (this.canViewMarket() ? { scope: this.scope(), days: this.period() } : undefined),
    loader: async ({ params, abortSignal }) => {
      if (!params.scope) return [];
      return this.monitor.market(params.scope.id, params.days, abortSignal);
    },
  });
  readonly reports = resource({
    params: this.scope,
    loader: ({ params, abortSignal }) => this.monitor.feedback(params.id, undefined, abortSignal),
  });
  readonly summary = computed(() => feedback(this.reports.hasValue() ? this.reports.value() : []));
  readonly selected = linkedSignal({
    source: () => this.summary().mine,
    computation: (mine) => mine ?? null,
  });
  readonly saving = signal(false);
  readonly archive = resource({
    loader: ({ abortSignal }) => this.monitor.archive(abortSignal),
  });
  readonly days = computed(() =>
    continuousDays([...snapshot, ...(this.archive.hasValue() ? this.archive.value() : [])]),
  );
  readonly latest = computed(() => this.days()[this.days().length - 1]);
  readonly baseline = computed(() => this.days().slice(-21));
  readonly indicators = computed(() => {
    const report = this.summary(),
      avg = mean(this.baseline(), 'bans'),
      n = this.latest().bans;
    const top = this.market.hasValue()
      ? this.market
          .value()
          .filter((row) => row.kind === 'brand' && row.recent > 0)
          .sort((a, b) => b.recent - a.recent)[0]
      : undefined;
    return [
      {
        icon: LucideActivity,
        label: 'Technik · 60 Minuten',
        value: this.reports.error()
          ? 'Nicht verfügbar'
          : this.reports.isLoading() && !this.reports.hasValue()
            ? 'Wird geladen …'
            : report.status,
        note: report.total + ' Rückmeldungen zu Vinted DE',
      },
      {
        icon: LucideShieldCheck,
        label: 'Sperrtrend · EU',
        value:
          this.baseline().length >= 7 && avg
            ? levels[level(n, avg)] + ' · ' + change(n, avg)
            : 'Zu wenig Daten',
        note: 'Zum ' + this.baseline().length + '-Tage-Schnitt',
      },
      {
        icon: LucideTrendingUp,
        label: 'Meistverkaufte Marke · ' + this.period() + ' Tage',
        value: !this.canViewMarket()
          ? 'Nur für Admins'
          : this.market.error()
            ? 'Nicht verfügbar'
            : this.market.isLoading()
              ? 'Wird geladen …'
              : (top?.label ?? 'Keine Zuordnung'),
        note: top ? number(top.recent) + ' Artikel im Arbeitsbereich' : 'Eigener Arbeitsbereich',
      },
    ];
  });

  constructor() {
    const timer = setInterval(() => {
      if (!document.hidden && !this.saving() && this.selected() === (this.summary().mine ?? null))
        this.reports.reload();
    }, 60000);
    this.destroy.onDestroy(() => clearInterval(timer));
  }

  async submit() {
    const scope = this.scope(),
      category = this.selected();
    if (
      !scope ||
      !category ||
      category === this.summary().mine ||
      this.saving() ||
      this.reports.isLoading()
    )
      return;
    this.saving.set(true);
    try {
      const data = await this.monitor.feedback(scope.id, category);
      if (this.destroy.destroyed || this.scope() !== scope) return;
      this.reports.set(data);
      this.toast.success('Deine Rückmeldung wurde gespeichert.');
    } catch {
      if (!this.destroy.destroyed && this.scope() === scope)
        this.toast.error('Rückmeldung konnte nicht gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }
}
