import {
  computed,
  inject,
  Injectable,
  linkedSignal,
  resource,
  signal,
  type Signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime } from 'rxjs';
import { dateKey, windowFor } from '../../../core/models/sale-period';
import { readContext } from '../../../core/services/pending-read';
import { SalesService } from '../../../core/services/sales.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { latestResourceValue } from '../../../core/utils/latest-resource-value';
import type { SalesListCriteria, SalesPage } from '../models/sales-page.models';

export const SALES_PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 250;

interface SalesPageRequest extends SalesListCriteria {
  readonly workspaceId: string;
}

/** Seitenweise Verkaufsliste einer geöffneten Ansicht. */
@Injectable()
export class SalesListStore {
  private readonly supabase = inject(SupabaseService);
  private readonly sales = inject(SalesService);
  private readonly workspace = inject(WorkspaceService);
  private readonly syncStatus = inject(SyncStatusService);

  private readonly criteriaSource = signal<Signal<SalesListCriteria> | null>(null);
  private readonly search = toSignal(
    toObservable(computed(() => this.criteriaSource()?.().search.trim() ?? '')).pipe(
      debounceTime(SEARCH_DELAY_MS),
    ),
    { initialValue: '' },
  );
  private readonly request = computed<SalesPageRequest | null>(
    () => {
      const criteria = this.criteriaSource()?.();
      const workspaceId = this.workspace.currentWorkspace()?.id;
      return criteria && workspaceId ? { ...criteria, search: this.search(), workspaceId } : null;
    },
    { equal: (first, second) => JSON.stringify(first) === JSON.stringify(second) },
  );
  /** Jede neue Auswahl beginnt auf Seite 1; ein verlinkter Verkauf bestimmt die erste Seite. */
  private readonly position = linkedSignal<
    SalesPageRequest | null,
    { readonly page: number; readonly saleId: string | null }
  >({
    source: this.request,
    computation: (next, previous) => ({
      page: 1,
      saleId: next && next.saleId !== previous?.source?.saleId ? next.saleId : null,
    }),
  });

  private readonly result = resource({
    params: () => {
      const request = this.request();
      if (!request) return undefined;
      return {
        request,
        position: this.position(),
        context: readContext(this.workspace),
        changeCount: this.sales.changeCount(),
      };
    },
    loader: ({ params, abortSignal }) =>
      this.readPage(params.request, params.position, abortSignal),
  });

  /** Beim Nachladen bleibt die bisherige Seite sichtbar, nach einem Kontowechsel nicht. */
  readonly page = latestResourceValue(this.result, () => readContext(this.workspace));
  readonly isLoading = this.result.isLoading;
  readonly loadError = computed(() => this.result.error() ?? null);
  readonly pageNumber = computed(() =>
    this.isLoading() ? this.position().page : (this.page()?.page ?? 1),
  );

  connect(criteria: Signal<SalesListCriteria>): void {
    this.criteriaSource.set(criteria);
  }

  goToPage(page: number): void {
    this.position.set({ page, saleId: null });
  }

  reload(): void {
    this.result.reload();
  }

  private async readPage(
    request: SalesPageRequest,
    position: { readonly page: number; readonly saleId: string | null },
    abortSignal: AbortSignal,
  ): Promise<SalesPage> {
    const period = request.range ? windowFor(request.range, new Date()) : null;
    const { data, error } = await this.supabase.client
      .rpc('read_sales_page', {
        p_workspace_id: request.workspaceId,
        p_search: request.search || undefined,
        p_platform: request.platform ?? undefined,
        p_platform_group: request.platformGroup ? [...request.platformGroup] : undefined,
        p_returned_only: request.returnedOnly,
        p_from: period ? dateKey(period.start) : undefined,
        p_to: period ? dateKey(period.end) : undefined,
        p_sort: request.sort.field,
        p_ascending: request.sort.direction === 'asc',
        p_page: position.page,
        p_page_size: SALES_PAGE_SIZE,
        p_sale_id: position.saleId ?? undefined,
      })
      .abortSignal(abortSignal);
    // Überholte Abfragen verwirft die Ansicht; sie sind kein Fehler.
    if (abortSignal.aborted) throw new DOMException('Überholt', 'AbortError');
    if (error || !data)
      throw this.syncStatus.melde(
        'Laden der Verkäufe',
        error ?? new Error('Die Verkaufsliste ist leer angekommen.'),
      );
    return data as unknown as SalesPage;
  }
}
