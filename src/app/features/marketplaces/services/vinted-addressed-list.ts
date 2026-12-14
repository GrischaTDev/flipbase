import { computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { LoggerService } from '../../../core/services/logger.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { MarketplaceEntry } from '../models/marketplace-read.models';
import { MarketplaceResponseError } from '../models/marketplace-response';
import { vintedAccountLabels } from '../models/vinted-account-labels';
import {
  vintedAccountEntryKey,
  type VintedAccountListPage,
  type VintedAccountListRequest,
} from '../models/vinted-account-list';
import { MarketplaceAccountStore } from './marketplace-account.store';
import { MarketplaceApiError, MarketplaceApiService } from './marketplace-api.service';
import { VintedAccountViewService } from './vinted-account-view.service';
import { vintedAccountListVersion } from './vinted-list-first-pages';

type ListOptions = Omit<
  VintedAccountListRequest,
  'workspaceId' | 'connectionId' | 'cursor' | 'entryId'
>;

const listRetryDelays = [500, 1500] as const;

/** Nur bekannte vorübergehende Lesefehler wiederholen, keine Rechte- oder Antwortfehler. */
function canRetryListRead(error: unknown): boolean {
  if (!(error instanceof MarketplaceApiError) || error.code !== 'request_failed') return false;
  const { code, status } = error.response ?? {};
  // Ein SQL-Abbruch kann eine dauerhaft zu teure Abfrage sein, auch hinter einem Gateway-Timeout.
  if (code === '57014') return false;
  return (
    (status !== undefined && [0, 408, 429, 502, 503, 504].includes(status)) ||
    (code !== undefined && ['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'].includes(code))
  );
}

export function createVintedAccountList(
  options: () => ListOptions | null,
  includeSelectedAccount: () => boolean = () => false,
) {
  const accountView = inject(VintedAccountViewService);
  const accounts = inject(MarketplaceAccountStore);
  const api = inject(MarketplaceApiService);
  const workspace = inject(WorkspaceService);
  const auth = inject(AuthService);
  const logger = inject(LoggerService);
  const labels = computed(() => vintedAccountLabels(accounts.connections()));
  const request = computed(
    () => {
      const allAccounts = accountView.showAllAccounts();
      if ((!allAccounts && !includeSelectedAccount()) || !accounts.canManage()) return null;
      const userId = auth.currentUser()?.id;
      const workspaceId = workspace.currentWorkspace()?.id;
      const connections = accounts.connections();
      if (!userId || !workspaceId || !connections.length) return null;
      const filters = options();
      if (!filters) return null;
      const connectionId = allAccounts ? undefined : accounts.selectedConnection()?.connectionId;
      if (!allAccounts && !connectionId) return null;
      const input = { ...filters, workspaceId, ...(connectionId ? { connectionId } : {}) };
      const { key, freshness } = vintedAccountListVersion(userId, connections, input);
      return { key: connectionId ? JSON.stringify([key, connectionId]) : key, freshness, input };
    },
    { equal: (left, right) => left?.key === right?.key && left?.freshness === right?.freshness },
  );
  const state = signal<{
    readonly key: string;
    readonly page: VintedAccountListPage | null;
    readonly loading: boolean;
    readonly error: string | null;
  } | null>(null);
  const current = computed(() => {
    const result = state();
    return result?.key === request()?.key ? result : null;
  });
  let revision = 0;
  let destroyed = false;
  let cancelRetry: (() => void) | null = null;
  const publicationRefreshes = new Map<string, symbol>();
  inject(DestroyRef).onDestroy(() => {
    destroyed = true;
    revision++;
    cancelPendingRetry();
  });
  const observeImports = computed(() => accountView.showAllAccounts() && request() !== null);
  effect((onCleanup) => {
    if (observeImports()) onCleanup(untracked(() => accounts.observeCombinedImports()));
  });

  function cancelPendingRetry(): void {
    const cancel = cancelRetry;
    cancelRetry = null;
    cancel?.();
  }

  function waitForRetry(delay: number): Promise<void> {
    return new Promise((resolve) => {
      const handle = setTimeout(() => {
        cancelRetry = null;
        resolve();
      }, delay);
      cancelRetry = () => {
        clearTimeout(handle);
        resolve();
      };
    });
  }

  async function load(append = false): Promise<void> {
    if (destroyed) return;
    const target = request();
    if (!target) {
      revision++;
      cancelPendingRetry();
      return;
    }
    const previous = current();
    if (append && (!previous?.page?.nextCursor || previous.loading)) return;
    const activeRevision = ++revision;
    cancelPendingRetry();
    const isCurrent = () =>
      !destroyed &&
      request()?.key === target.key &&
      request()?.freshness === target.freshness &&
      revision === activeRevision;
    const firstPages =
      target.input.kind === 'publication' ||
      target.input.kind === 'conversation' ||
      target.input.kind === 'sale'
        ? accounts.vintedListFirstPages
        : null;
    const previousPage = previous?.page ?? firstPages?.get(target) ?? null;
    if (!append && firstPages && previousPage && firstPages.isFresh(target)) {
      state.set({ key: target.key, page: previousPage, loading: false, error: null });
      return;
    }
    state.set({ key: target.key, page: previousPage, loading: true, error: null });
    for (let attempt = 0; ; attempt++) {
      try {
        const cursor = append ? (previousPage?.nextCursor ?? undefined) : undefined;
        const firstPage =
          !append && firstPages
            ? await firstPages.loadFirstPage(target, () =>
                api.readVintedList({ ...target.input, cursor }),
              )
            : await api.readVintedList({ ...target.input, cursor });
        let page = firstPage;
        const entries = new Map(
          (append ? (previousPage?.items ?? []) : []).map((entry) => [
            vintedAccountEntryKey(entry),
            entry,
          ]),
        );
        const seen = new Set<string>();
        for (;;) {
          if (!isCurrent()) return;
          page.items.forEach((entry) => entries.set(vintedAccountEntryKey(entry), entry));
          if (append || entries.size >= (previousPage?.items.length ?? 0) || !page.nextCursor)
            break;
          if (seen.has(page.nextCursor)) break;
          seen.add(page.nextCursor);
          page = await api.readVintedList({ ...target.input, cursor: page.nextCursor });
        }
        state.set({
          key: target.key,
          page: { ...page, items: [...entries.values()] },
          loading: false,
          error: null,
        });
        return;
      } catch (error) {
        if (!isCurrent()) return;
        const apiError = error instanceof MarketplaceApiError ? error : null;
        logger.warn('Die Vinted-Liste konnte nicht geladen werden.', {
          kind: target.input.kind,
          code:
            apiError?.code ??
            (error instanceof MarketplaceResponseError ? 'invalid_response' : 'unexpected_error'),
          responseCode: apiError?.response?.code ?? null,
          status: apiError?.response?.status ?? null,
          attempt: attempt + 1,
        });
        const delay = listRetryDelays[attempt];
        if (delay !== undefined && canRetryListRead(error)) {
          await waitForRetry(delay);
          if (!isCurrent()) return;
          continue;
        }
        const forbidden = apiError?.code === 'forbidden';
        if (forbidden) accounts.vintedListFirstPages.clear();
        state.set({
          key: target.key,
          page: forbidden ? null : previousPage,
          loading: false,
          error: 'Die Vinted-Daten konnten nicht geladen werden.',
        });
        return;
      }
    }
  }

  async function refreshPublication(
    entry: Pick<MarketplaceEntry, 'workspaceId' | 'connectionId' | 'id'>,
  ): Promise<void> {
    if (destroyed) return;
    const target = request();
    const previous = current();
    const entryKey = vintedAccountEntryKey(entry);
    if (
      target?.input.kind !== 'publication' ||
      target.input.workspaceId !== entry.workspaceId ||
      !previous?.page ||
      previous.loading ||
      !previous.page.items.some((item) => vintedAccountEntryKey(item) === entryKey)
    )
      return;
    const activeRevision = revision;
    const selection = accounts.selectionVersion();
    const token = Symbol();
    publicationRefreshes.set(entryKey, token);
    try {
      const updated = await api.readPublication(
        { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
        entry.id,
      );
      if (
        !updated ||
        vintedAccountEntryKey(updated) !== entryKey ||
        request()?.key !== target.key ||
        request()?.freshness !== target.freshness ||
        revision !== activeRevision ||
        publicationRefreshes.get(entryKey) !== token
      )
        return;
      state.update((result) =>
        result?.page
          ? {
              ...result,
              page: {
                ...result.page,
                items: result.page.items.map((item) =>
                  vintedAccountEntryKey(item) === entryKey ? updated : item,
                ),
              },
            }
          : result,
      );
      accounts.vintedListFirstPages.updateEntry(target.key, updated);
      if (selection === accounts.selectionVersion()) accounts.replaceStoredPublication(updated);
    } catch {
      // Der bestehende Seitensatz bleibt sichtbar, wenn die Einzelzeile nicht geladen werden kann.
    } finally {
      if (publicationRefreshes.get(entryKey) === token) publicationRefreshes.delete(entryKey);
    }
  }

  effect(() => {
    request();
    untracked(() => void load());
  });
  return {
    showAllAccounts: accountView.showAllAccounts,
    active: computed(() => request() !== null),
    labels,
    page: computed(() => current()?.page ?? null),
    loading: computed(() => !!request() && (current()?.loading ?? true)),
    error: computed(() => current()?.error ?? null),
    loadMore: () => load(true),
    refreshPublication,
    refresh: () => {
      if (destroyed) return Promise.resolve();
      const target = request();
      if (target) accounts.vintedListFirstPages.invalidate(target.key);
      return load();
    },
  };
}
