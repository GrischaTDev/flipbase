import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  LucideLoader2 as Loader2,
  LucideLock as Lock,
  LucidePlug as Plug,
  LucideRefreshCw as RefreshCw,
  LucideSearch as Search,
  LucideX as X,
} from '@lucide/angular';
import { LucideDynamicIcon } from '@lucide/angular';
import {
  canProbeVintedInterface,
  vintedInterfaceAreas,
} from '../../../../../../supabase/functions/_shared/vinted-interfaces';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../../shared/components/segmented-choice/segmented-choice.component';
import {
  applyProbeResults,
  filterInterfaces,
  interfaceChannels,
  interfaceFiles,
  methodBadgeTone,
  PROVIDER_INTERFACES,
  statusBadgePresentation,
  summarizeInterfaces,
  type BundleScanResult,
  type InterfaceHealthStatus,
  type ProviderInterfaceEntry,
  type ProviderPlatform,
} from '../../models/provider-interfaces';
import { ProviderInterfaceService } from '../../services/provider-interface.service';

type StatusFilter = 'all' | InterfaceHealthStatus;

@Component({
  selector: 'app-provider-interfaces',
  imports: [
    DatePipe,
    LucideDynamicIcon,
    BadgeComponent,
    ButtonComponent,
    CustomSelectComponent,
    DataTableComponent,
    PageHeaderComponent,
    SegmentedChoiceComponent,
  ],
  templateUrl: './provider-interfaces.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
    '(document:keydown.escape)': 'closeDrawer()',
  },
})
export class ProviderInterfacesComponent {
  private readonly probeService = inject(ProviderInterfaceService);

  protected readonly icons = {
    plug: Plug,
    refresh: RefreshCw,
    search: Search,
    loader: Loader2,
    lock: Lock,
    close: X,
  };

  readonly entries = signal<readonly ProviderInterfaceEntry[]>(PROVIDER_INTERFACES);
  readonly platform = signal<ProviderPlatform>('vinted');
  readonly statusFilter = signal<StatusFilter>('all');
  readonly areaFilter = signal<string>('all');
  readonly searchQuery = signal<string>('');
  readonly page = signal(1);
  readonly pageSize = 15;

  readonly probingIds = signal<ReadonlySet<string>>(new Set());
  readonly probingAll = signal(false);
  readonly scanningBundles = signal(false);
  readonly lastCheckedAt = signal<string | null>(null);
  readonly bundleScan = signal<BundleScanResult | null>(null);
  readonly error = signal<string | null>(null);
  readonly selectedId = signal<string | null>(null);

  protected readonly platformOptions: readonly SegmentedChoiceOption<ProviderPlatform>[] = [
    { value: 'vinted', label: 'Vinted' },
    { value: 'kleinanzeigen', label: 'Kleinanzeigen' },
    { value: 'ebay', label: 'eBay' },
  ];

  protected readonly statusOptions = computed<readonly SegmentedChoiceOption<StatusFilter>[]>(
    () => {
      const s = this.summary();
      return [
        { value: 'all', label: 'Alle' },
        { value: 'ok', label: 'Erreichbar', count: s.ok },
        { value: 'warn', label: 'Frühwarnung', count: s.warn },
        { value: 'error', label: 'Gestört', count: s.error, countTone: 'critical' },
      ];
    },
  );

  protected readonly areaOptions: readonly SelectOption<string>[] = [
    { value: 'all', label: 'Alle Bereiche' },
    ...vintedInterfaceAreas.map((area) => ({ value: area, label: area })),
  ];

  protected readonly platformEntries = computed(() =>
    this.entries().filter((entry) => entry.platform === this.platform()),
  );

  protected readonly summary = computed(() => summarizeInterfaces(this.platformEntries()));

  protected readonly filteredEntries = computed(() =>
    filterInterfaces(this.entries(), {
      platform: this.platform(),
      status: this.statusFilter(),
      area: this.areaFilter(),
      query: this.searchQuery(),
    }),
  );

  protected readonly pagedEntries = computed(() => {
    const start = (this.page() - 1) * this.pageSize;
    return this.filteredEntries().slice(start, start + this.pageSize);
  });

  protected readonly selectedEntry = computed(() => {
    const id = this.selectedId();
    return id ? (this.entries().find((entry) => entry.id === id) ?? null) : null;
  });

  protected readonly emptyTitle = computed(() =>
    this.platform() === 'vinted'
      ? 'Keine passenden Schnittstellen gefunden'
      : 'Noch keine automatischen Endpunkt-Proben eingerichtet',
  );

  protected readonly emptyText = computed(() =>
    this.platform() === 'vinted'
      ? 'Passe Filter oder Suchbegriff an, um registrierte Vinted-Endpunkte anzuzeigen.'
      : 'Für diese Plattform sind keine Schnittstellen hinterlegt.',
  );

  isProbing(id: string): boolean {
    return this.probingIds().has(id);
  }

  methodTone(entry: ProviderInterfaceEntry) {
    return methodBadgeTone(entry.method);
  }

  statusBadge(entry: ProviderInterfaceEntry) {
    return statusBadgePresentation(entry);
  }

  protected readonly canProbe = canProbeVintedInterface;
  protected readonly channels = interfaceChannels;
  protected readonly files = interfaceFiles;

  latencyBars(entry: ProviderInterfaceEntry): readonly number[] {
    const values =
      entry.latencyHistory.length > 0
        ? entry.latencyHistory
        : entry.latencyMs !== null
          ? [entry.latencyMs]
          : [];
    if (values.length === 0) return [25, 25, 25, 25, 25];
    const max = Math.max(...values, 200);
    const padded = [...Array(Math.max(0, 5 - values.length)).fill(values[0]!), ...values].slice(-5);
    return padded.map((value) => Math.max(20, Math.min(100, Math.round((value / max) * 100))));
  }

  selectPlatform(platform: ProviderPlatform | null): void {
    if (!platform) return;
    this.platform.set(platform);
    this.statusFilter.set('all');
    this.areaFilter.set('all');
    this.searchQuery.set('');
    this.page.set(1);
    this.closeDrawer();
  }

  selectStatus(status: StatusFilter | null): void {
    if (!status) return;
    this.statusFilter.set(status);
    this.page.set(1);
  }

  toggleKpiFilter(target: InterfaceHealthStatus): void {
    this.statusFilter.update((current) => (current === target ? 'all' : target));
    this.page.set(1);
  }

  openDrawer(id: string): void {
    this.selectedId.set(id);
  }

  closeDrawer(): void {
    this.selectedId.set(null);
  }

  async probeOne(id: string, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.probingIds().has(id)) return;
    this.error.set(null);
    this.setProbing([id], true);
    try {
      const response = await this.probeService.probeEndpoints([id]);
      this.entries.update((current) => applyProbeResults(current, response.results));
      this.lastCheckedAt.set(response.checkedAt);
    } catch (caught) {
      this.error.set(
        caught instanceof Error ? caught.message : 'Die Schnittstellenprüfung ist fehlgeschlagen.',
      );
    } finally {
      this.setProbing([id], false);
    }
  }

  async probeAll(): Promise<void> {
    const ids = this.platformEntries()
      .filter(canProbeVintedInterface)
      .map((entry) => entry.id);
    if (ids.length === 0 || this.probingAll()) return;
    this.error.set(null);
    this.probingAll.set(true);
    this.setProbing(ids, true);
    try {
      const response = await this.probeService.probeEndpoints(ids);
      this.entries.update((current) => applyProbeResults(current, response.results));
      this.lastCheckedAt.set(response.checkedAt);
    } catch (caught) {
      this.error.set(
        caught instanceof Error ? caught.message : 'Die Sammelprüfung ist fehlgeschlagen.',
      );
    } finally {
      this.setProbing(ids, false);
      this.probingAll.set(false);
    }
  }

  async scanBundles(): Promise<void> {
    if (this.scanningBundles()) return;
    this.error.set(null);
    this.scanningBundles.set(true);
    try {
      const result = await this.probeService.scanWebBundles();
      this.bundleScan.set(result);
      this.lastCheckedAt.set(result.checkedAt);
    } catch (caught) {
      this.error.set(
        caught instanceof Error ? caught.message : 'Der Web-Skript-Abgleich ist fehlgeschlagen.',
      );
    } finally {
      this.scanningBundles.set(false);
    }
  }

  private setProbing(ids: readonly string[], active: boolean): void {
    this.probingIds.update((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (active) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }
}
