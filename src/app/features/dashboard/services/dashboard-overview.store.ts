import { Injectable, computed, inject, signal } from '@angular/core';
import { readContext, workspaceValue } from '../../../core/services/pending-read';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { DashboardSaleRow } from '../../../core/models/flipbase.models';
import {
  DASHBOARD_ROW_CHUNK,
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
 * samt ihrer eigenen Auswahl sichtbar.
 */
@Injectable({ providedIn: 'root' })
export class DashboardOverviewStore {
  private readonly supabase = inject(SupabaseService);
  private readonly workspace = inject(WorkspaceService);
  private readonly syncStatus = inject(SyncStatusService);

  readonly loaded = workspaceValue<LoadedOverview | null>(this.workspace, null);
  readonly data = computed(() => this.loaded()?.data ?? null);
  readonly error = workspaceValue<Error | null>(this.workspace, null);
  /** Bleibt auch nach einem Ladefehler bekannt, damit sich die Plattformauswahl nicht verstellt. */
  readonly soldPlatforms = workspaceValue<readonly string[] | null>(this.workspace, null);
  readonly loading = signal(false);

  private overviewRequest = 0;
  private rowsPending: LoadedOverview | null = null;

  async load(request: DashboardOverviewRequest): Promise<void> {
    const context = readContext(this.workspace);
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!context || !workspaceId) return;
    const args = dashboardOverviewArguments(workspaceId, request);
    const key = JSON.stringify(args);
    const previous = this.loaded();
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
      this.loaded.set({ key, request, data: overview });
    } catch (cause: unknown) {
      if (!current()) return;
      // Werte einer anderen Auswahl dürfen nicht als Ergebnis der neuen erscheinen.
      if (this.loaded()?.key !== key) this.loaded.set(null);
      this.error.set(this.syncStatus.melde('Laden der Übersicht', cause));
    } finally {
      if (id === this.overviewRequest) this.loading.set(false);
    }
  }

  /** Lädt die nächsten Zeilen, sobald weniger als `needed` der vorhandenen Verkäufe bekannt sind. */
  async ensureRows(needed: number): Promise<void> {
    const shown = this.loaded();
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
      if (this.loaded() !== shown) return;
      if (error) throw error;
      const ids = new Set(known.map((row) => row.saleId));
      // Ein inzwischen gebuchter Verkauf verschiebt die Seiten, seine Nachbarn kommen dann doppelt.
      const added = (data as unknown as DashboardSaleRow[]).filter((row) => !ids.has(row.saleId));
      if (added.length)
        this.loaded.set({ ...shown, data: { ...shown.data, rows: [...known, ...added] } });
    } catch (cause: unknown) {
      if (this.loaded() === shown)
        this.error.set(this.syncStatus.melde('Laden der letzten Verkäufe', cause));
    } finally {
      if (this.rowsPending === shown) this.rowsPending = null;
    }
  }
}
