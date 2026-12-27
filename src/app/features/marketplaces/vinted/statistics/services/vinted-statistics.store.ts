import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { LastKnownValuesService } from '../../../../../core/services/last-known-values.service';
import type {
  VintedStatisticsOverview,
  VintedStatisticsRange,
  VintedStatisticsRequestScope,
} from '../models/vinted-statistics-overview';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedAccountViewService } from '../../accounts/services/vinted-account-view.service';

export const VINTED_STATISTICS_START_RANGE: VintedStatisticsRange = '7d';

export function vintedStatisticsKey(
  { workspaceId, connectionId }: VintedStatisticsRequestScope,
  range: VintedStatisticsRange,
): string {
  return `vinted-statistics:${workspaceId}:${connectionId ?? ''}:${range}`;
}

export type VintedStatisticsAccountScope = 'account' | 'all';

interface StatisticsRequest {
  readonly scope: VintedStatisticsRequestScope;
  readonly range: VintedStatisticsRange;
  /** Wessen Zahlen gezeigt werden: Workspace, Konto, Zeitraum und Auswahlversion. */
  readonly selection: string;
  /** Zusätzlich Neuladen und Messzeitpunkte: bestimmt, wann erneut geladen wird. */
  readonly key: string;
}

/** Zustand der Statistikseite; verspätete Antworten dürfen weder Konto noch Zeitraum ersetzen. */
@Injectable()
export class VintedStatisticsStore {
  private readonly account = inject(MarketplaceAccountStore);
  private readonly api = inject(MarketplaceApiService);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly selectedRange = signal(VINTED_STATISTICS_START_RANGE);
  private readonly reloads = signal(0);
  private readonly result = signal<{
    selection: string;
    key: string;
    overview: VintedStatisticsOverview;
  } | null>(null);
  private readonly failedKey = signal<string | null>(null);
  private revision = 0;

  readonly range = this.selectedRange.asReadonly();
  readonly canCombineAccounts = computed(() => this.account.connections().length > 1);
  readonly accountScope = computed<VintedStatisticsAccountScope>(() =>
    this.canCombineAccounts() && this.accountView.showAllAccounts() ? 'all' : 'account',
  );
  // Solange der Kontostand noch lädt, stünde der Abruf sofort wieder zur Wiederholung an.
  private readonly waitingForAccount = computed(
    () =>
      this.accountScope() === 'account' &&
      this.account.loadingSnapshot() &&
      !this.account.snapshot(),
  );
  // Gleicher Schlüssel heißt gleiche Anfrage: fremde Kontoänderungen lösen keinen neuen Abruf aus.
  private readonly request = computed<StatisticsRequest | null>(
    () => {
      const allAccounts = this.accountScope() === 'all';
      const connection = allAccounts
        ? this.account.connections()[0]
        : this.account.selectedConnection();
      if (!connection || !this.account.canManage() || this.waitingForAccount()) return null;
      const scope: VintedStatisticsRequestScope = {
        workspaceId: connection.workspaceId,
        connectionId: allAccounts ? null : connection.connectionId,
      };
      const range = this.range();
      // Ein neuer Abruf ändert die Messzeitpunkte und lädt die Statistik neu. Für alle Konten
      // zählt der letzte Abruf jedes Kontos, sonst nur der des gewählten.
      const observed =
        scope.connectionId === null
          ? this.account
              .connections()
              .map((item) => [item.connectionId, item.lastSyncedAt])
              .join(',')
          : this.account
              .snapshot()
              ?.publications.items.map((entry) => entry.metrics.observedAt)
              .join(',');
      const selection = JSON.stringify([
        scope.workspaceId,
        scope.connectionId,
        range,
        allAccounts ? null : this.account.selectionVersion(),
      ]);
      return {
        scope,
        range,
        selection,
        key: JSON.stringify([selection, this.reloads(), observed ?? null]),
      };
    },
    { equal: (left, right) => left?.key === right?.key },
  );
  // Neuladen und neue Messzeitpunkte behalten die sichtbaren Zahlen, bis die Antwort da ist.
  readonly overview = computed(() => {
    const result = this.result();
    return result && result.selection === this.request()?.selection ? result.overview : null;
  });
  readonly error = computed(() =>
    this.request() && this.failedKey() === this.request()!.key
      ? 'Die Statistik konnte nicht geladen werden.'
      : null,
  );
  readonly loading = computed(() => {
    const request = this.request();
    if (!request) return this.waitingForAccount() && this.account.canManage();
    return this.result()?.key !== request.key && this.failedKey() !== request.key;
  });

  constructor() {
    effect(() => {
      const request = this.request();
      untracked(() => {
        const revision = ++this.revision;
        if (!request) {
          this.result.set(null);
          this.failedKey.set(null);
          return;
        }
        const knownKey = vintedStatisticsKey(request.scope, request.range);
        const context = this.lastKnown.currentContext();
        const known = this.lastKnown.read<VintedStatisticsOverview>(knownKey);
        if (known && this.result()?.selection !== request.selection)
          this.result.set({ selection: request.selection, key: '', overview: known });
        void this.api
          .readStatisticsOverview(request.scope, request.range)
          .then((overview) => {
            if (revision !== this.revision) return;
            this.failedKey.set(null);
            this.lastKnown.store(knownKey, overview, context);
            this.result.set({ selection: request.selection, key: request.key, overview });
          })
          .catch(() => {
            if (revision !== this.revision) return;
            // Scheitert nur die Aktualisierung, bleiben die Zahlen derselben Auswahl stehen.
            if (this.result()?.selection !== request.selection) this.result.set(null);
            this.failedKey.set(request.key);
          });
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.revision++;
    });
  }

  selectAccountScope(scope: VintedStatisticsAccountScope): void {
    this.accountView.selectAccountView(scope === 'all');
  }
  selectRange(range: VintedStatisticsRange): void {
    this.selectedRange.set(range);
  }
  reload(): void {
    this.reloads.update((count) => count + 1);
  }
}
