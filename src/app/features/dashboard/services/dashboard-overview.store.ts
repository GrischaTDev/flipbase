import { Injectable, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { LastOverviewStartService } from '../../../core/services/last-overview-start.service';
import {
  MarketplaceSettingsService,
  enabledMarketplaces,
} from '../../../core/services/marketplace-settings.service';
import { readContext, workspaceValue } from '../../../core/services/pending-read';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { DashboardSaleRow } from '../../../core/models/flipbase.models';
import { calendarDate, dateKey } from '../../../core/models/sale-period';
import {
  type LastOverview,
  type LastOverviewOwner,
  belongsTo,
  readLastOverview,
  saveLastOverview,
} from '../../../core/utils/last-overview-storage';
import {
  DASHBOARD_ROW_CHUNK,
  DASHBOARD_VISIBLE_ROWS,
  type DashboardOverviewData,
  type DashboardOverviewRequest,
  dashboardOverviewArguments,
  dashboardSelectionArguments,
} from '../models/dashboard-overview-data';

interface LoadedOverview {
  readonly key: string;
  readonly request: DashboardOverviewRequest;
  readonly data: DashboardOverviewData;
}

/** Höchstzahl an Zeilen, die die Datenbank in einem Abruf liefert. */
const MAX_ROWS = 100;

/**
 * Werte der Übersicht aus der Datenbank. Bleiben zwischen Besuchen erhalten und werden bei jedem
 * Besuch im Hintergrund erneuert. Bis zur Antwort auf eine neue Auswahl bleibt die vorherige
 * samt ihrer eigenen Auswahl sichtbar. Vor der ersten Antwort zeigt sie den letzten auf diesem
 * Gerät gespeicherten Stand.
 */
@Injectable({ providedIn: 'root' })
export class DashboardOverviewStore {
  private readonly supabase = inject(SupabaseService);
  private readonly workspace = inject(WorkspaceService);
  private readonly syncStatus = inject(SyncStatusService);

  private readonly start = inject(LastOverviewStartService);
  private readonly markets = inject(MarketplaceSettingsService);

  /** Rechte des bestätigten Kontos. `null`, solange die Zugangsprüfung läuft. */
  private readonly owner = computed<LastOverviewOwner | null>(() => {
    const context = this.workspace.readContext?.();
    return context
      ? {
          userId: context.scope.userId,
          workspaceId: context.workspaceId,
          role: context.role,
          permissions: context.permissions,
          shop: context.shop,
        }
      : null;
  });
  /** Erst dann darf die Übersicht laden und fällige Serienausgaben buchen. */
  readonly accessConfirmed = computed(() => !this.start.unconfirmed());
  private readonly fetched = workspaceValue<LoadedOverview | null>(this.workspace, null);
  private readonly stored = linkedSignal<LastOverview | null>(() => {
    const owner = this.owner();
    if (!owner) return this.start.checking() ? this.start.overview() : null;
    const overview = readLastOverview(owner.userId);
    return overview && belongsTo(overview, owner) ? overview : null;
  });
  private readonly storedOverview = computed(() => {
    const overview = this.stored();
    return overview && toLoadedOverview(overview);
  });

  /** Sichtbare Werte: die Antwort der Datenbank, bis dahin der gespeicherte Stand. */
  readonly loaded = computed(() => this.fetched() ?? this.storedOverview());
  readonly data = computed(() => this.loaded()?.data ?? null);
  /** Nur Werte aus der Datenbank, ohne den gespeicherten Stand. */
  readonly fetchedData = computed(() => this.fetched()?.data ?? null);
  /** Zeitpunkt des gespeicherten Stands, solange er statt der Antwort sichtbar ist. */
  readonly storedAt = computed(() => (this.fetched() ? null : (this.stored()?.savedAt ?? null)));
  /** Auswahl des gespeicherten Stands, solange die eigene Auswahl noch nicht bekannt ist. */
  readonly startRequest = computed(() =>
    this.start.checking() && !this.owner() ? (this.storedOverview()?.request ?? null) : null,
  );
  readonly error = workspaceValue<Error | null>(this.workspace, null);
  /** Bleibt auch nach einem Ladefehler bekannt, damit sich die Plattformauswahl nicht verstellt. */
  readonly soldPlatforms = workspaceValue<readonly string[] | null>(this.workspace, null);
  readonly loading = signal(false);

  private overviewRequest = 0;
  private rowsPending: LoadedOverview | null = null;

  constructor() {
    effect(() => {
      const owner = this.owner();
      const fetched = this.fetched();
      if (!owner || !fetched || !this.markets.ready()) return;
      const { request, data } = fetched;
      saveLastOverview({
        ...owner,
        savedAt: Date.now(),
        range: request.range,
        platform: request.platform,
        today: dateKey(request.today),
        marketplaces: enabledMarketplaces(this.markets.settings()),
        // Nur was die Übersicht beim Öffnen zeigt, also ohne Bestellnummern und Folgeseiten.
        data: {
          ...data,
          rows: data.rows.slice(0, DASHBOARD_VISIBLE_ROWS),
          purchaseDrafts: 0,
          openPackages: [],
        },
      });
    });
  }

  async load(request: DashboardOverviewRequest): Promise<void> {
    const context = readContext(this.workspace);
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!context || !workspaceId) return;
    const args = dashboardOverviewArguments(workspaceId, request);
    const key = JSON.stringify(args);
    const previous = this.fetched();
    // Bereits geöffnete Folgeseiten bleiben bei einer Erneuerung derselben Auswahl gefüllt.
    const rows = previous?.key === key ? previous.data.rows.length : 0;
    const chunks = Math.max(1, Math.ceil(rows / DASHBOARD_ROW_CHUNK));
    const id = ++this.overviewRequest;
    const current = () => id === this.overviewRequest && context === readContext(this.workspace);
    this.error.set(null);
    this.loading.set(true);
    try {
      const { data, error } = await this.supabase.client.rpc('read_dashboard_overview', {
        ...args,
        p_row_limit: Math.min(MAX_ROWS, chunks * DASHBOARD_ROW_CHUNK),
      });
      if (!current()) return;
      if (error) throw error;
      const overview = data as unknown as DashboardOverviewData;
      this.soldPlatforms.set(overview.soldPlatforms);
      this.fetched.set({ key, request, data: overview });
    } catch (cause: unknown) {
      if (!current()) return;
      // Werte einer anderen Auswahl dürfen nicht als Ergebnis der neuen erscheinen.
      if (this.loaded()?.key !== key) {
        this.fetched.set(null);
        this.stored.set(null);
      }
      this.error.set(this.syncStatus.report('Laden der Übersicht', cause));
    } finally {
      if (id === this.overviewRequest) this.loading.set(false);
    }
  }

  /** Lädt die nächsten Zeilen, sobald weniger als `needed` der vorhandenen Verkäufe bekannt sind. */
  async ensureRows(needed: number): Promise<void> {
    const shown = this.fetched();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!shown || !workspaceId || this.rowsPending === shown) return;
    const known = shown.data.rows;
    if (known.length >= Math.min(needed, shown.data.current.sales)) return;
    this.rowsPending = shown;
    try {
      const { data, error } = await this.supabase.client.rpc('dashboard_sale_page', {
        ...dashboardSelectionArguments(workspaceId, shown.request),
        // Aufgerundet, weil eine frühere Seite doppelte Zeilen verloren haben kann.
        p_page: Math.ceil(known.length / DASHBOARD_ROW_CHUNK) + 1,
        p_page_size: DASHBOARD_ROW_CHUNK,
      });
      if (this.fetched() !== shown) return;
      if (error) throw error;
      const ids = new Set(known.map((row) => row.saleId));
      // Ein inzwischen gebuchter Verkauf verschiebt die Seiten, seine Nachbarn kommen dann doppelt.
      const added = (data as unknown as DashboardSaleRow[]).filter((row) => !ids.has(row.saleId));
      if (added.length)
        this.fetched.set({ ...shown, data: { ...shown.data, rows: [...known, ...added] } });
    } catch (cause: unknown) {
      if (this.fetched() === shown)
        this.error.set(this.syncStatus.report('Laden der letzten Verkäufe', cause));
    } finally {
      if (this.rowsPending === shown) this.rowsPending = null;
    }
  }
}

function toLoadedOverview(overview: LastOverview): LoadedOverview {
  const request = {
    range: overview.range,
    platform: overview.platform,
    today: calendarDate(overview.today) ?? new Date(overview.savedAt),
  };
  const key = JSON.stringify(dashboardOverviewArguments(overview.workspaceId, request));
  return { key, request, data: overview.data };
}
