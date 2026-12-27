import { computed, inject, linkedSignal, resource, signal, type Signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime } from 'rxjs';
import { latestResourceValue } from '../utils/latest-resource-value';
import { PagedListCacheService } from './paged-list-cache.service';
import { readContext } from './pending-read';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceService } from './workspace.service';

export const LIST_PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 250;

/** Auswahl einer Liste. Die Datenbank filtert, sortiert und summiert damit alle Einträge. */
export interface PagedListCriteria {
  readonly search: string;
  /** Verlinkter Eintrag, dessen Seite zuerst erscheint. */
  readonly linkedEntryId: string | null;
}

export type PagedListRequest<Criteria extends PagedListCriteria> = Criteria & {
  readonly workspaceId: string;
};

export interface PagedListPosition {
  readonly page: number;
  readonly linkedEntryId: string | null;
}

interface PageQuery {
  abortSignal(signal: AbortSignal): PromiseLike<{ data: unknown; error: unknown }>;
}

/** Seitenweise Liste einer geöffneten Ansicht. */
export abstract class PagedListStore<
  Criteria extends PagedListCriteria,
  Page extends { readonly page: number },
> {
  protected readonly supabase = inject(SupabaseService);
  private readonly workspace = inject(WorkspaceService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly cache = inject(PagedListCacheService);

  /** Steigt mit jeder gebuchten Änderung; danach wird dieselbe Seite neu gelesen. */
  protected abstract readonly changeCount: Signal<number>;
  /** Bezeichnung des Ladevorgangs in Fehlermeldungen. */
  protected abstract readonly operation: string;
  protected abstract queryPage(
    request: PagedListRequest<Criteria>,
    position: PagedListPosition,
  ): PageQuery;

  private readonly criteriaSource = signal<Signal<Criteria> | null>(null);
  private readonly search = toSignal(
    toObservable(computed(() => this.criteriaSource()?.().search.trim() ?? '')).pipe(
      debounceTime(SEARCH_DELAY_MS),
    ),
    { initialValue: '' },
  );
  private readonly request = computed<PagedListRequest<Criteria> | null>(
    () => {
      const criteria = this.criteriaSource()?.();
      const workspaceId = this.workspace.currentWorkspace()?.id;
      return criteria && workspaceId ? { ...criteria, search: this.search(), workspaceId } : null;
    },
    { equal: (first, second) => JSON.stringify(first) === JSON.stringify(second) },
  );
  /** Jede neue Auswahl beginnt auf Seite 1; ein verlinkter Eintrag bestimmt die erste Seite. */
  private readonly position = linkedSignal<PagedListRequest<Criteria> | null, PagedListPosition>({
    source: this.request,
    computation: (next, previous) => ({
      page: 1,
      linkedEntryId:
        next && next.linkedEntryId !== previous?.source?.linkedEntryId ? next.linkedEntryId : null,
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
        changeCount: this.changeCount(),
      };
    },
    loader: ({ params, abortSignal }) =>
      this.readPage(params.request, params.position, params.context, abortSignal),
  });

  private readonly latestPage = latestResourceValue(this.result, () => readContext(this.workspace));
  /**
   * Beim Nachladen bleibt die bisherige Seite sichtbar, nach einem Kontowechsel nicht. Kennt die
   * Sitzung die gewählte Seite bereits, erscheint sie sofort.
   */
  readonly page = computed<Page | null>(() => {
    const latest = this.latestPage();
    const request = this.request();
    if (!request || !this.isLoading()) return latest;
    return (this.cache.read(this.cacheKey(request, this.position())) as Page | undefined) ?? latest;
  });
  readonly isLoading = this.result.isLoading;
  readonly loadError = computed(() => this.result.error() ?? null);
  /** Die Seite eines verlinkten Eintrags kennt erst die Antwort; bis dahin gilt die sichtbare. */
  readonly pageNumber = computed(() => {
    const { page, linkedEntryId } = this.position();
    return this.isLoading() && !linkedEntryId ? page : (this.page()?.page ?? 1);
  });

  connect(criteria: Signal<Criteria>): void {
    this.criteriaSource.set(criteria);
  }

  /** Liest die erste Seite im Voraus, damit die Ansicht beim Öffnen sofort gefüllt ist. */
  async preload(criteria: Criteria): Promise<Page | null> {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!workspaceId) return null;
    const request = { ...criteria, search: criteria.search.trim(), workspaceId };
    const position = { page: 1, linkedEntryId: null };
    const context = readContext(this.workspace);
    const { data, error } = await this.queryPage(request, position).abortSignal(
      new AbortController().signal,
    );
    // Beim Öffnen liest die Ansicht ohnehin neu und meldet einen bleibenden Fehler selbst.
    if (error || !data) return null;
    this.cache.store(this.cacheKey(request, position), data, context);
    return data as Page;
  }

  goToPage(page: number): void {
    this.position.set({ page, linkedEntryId: null });
  }

  reload(): void {
    this.result.reload();
  }

  private async readPage(
    request: PagedListRequest<Criteria>,
    position: PagedListPosition,
    context: unknown,
    abortSignal: AbortSignal,
  ): Promise<Page> {
    const { data, error } = await this.queryPage(request, position).abortSignal(abortSignal);
    // Überholte Abfragen verwirft die Ansicht; sie sind kein Fehler.
    if (abortSignal.aborted) throw new DOMException('Überholt', 'AbortError');
    if (error || !data)
      throw this.syncStatus.melde(
        this.operation,
        error ?? new Error('Die Liste ist leer angekommen.'),
      );
    const page = data as Page;
    this.cache.store(
      this.cacheKey(request, { page: page.page, linkedEntryId: null }),
      page,
      context,
    );
    return page;
  }

  private cacheKey(request: PagedListRequest<Criteria>, position: PagedListPosition): string {
    // Die Reihenfolge der Felder hängt davon ab, wer die Auswahl zusammengestellt hat.
    const fields = Object.entries({ ...request, linkedEntryId: position.linkedEntryId }).sort(
      ([first], [second]) => first.localeCompare(second),
    );
    return JSON.stringify([this.operation, position.page, fields]);
  }
}
