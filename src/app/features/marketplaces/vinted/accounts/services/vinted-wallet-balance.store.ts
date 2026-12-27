import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { LastKnownValuesService } from '../../../../../core/services/last-known-values.service';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  parseVintedWalletBalanceRow,
  vintedWalletTotals,
  type VintedWalletBalance,
} from '../models/vinted-wallet-balance';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import { MarketplaceAccountStore } from './marketplace-account.store';

type WalletAccount = Pick<MarketplaceConnection, 'workspaceId' | 'connectionId'>;

export function vintedWalletBalancesKey(accounts: readonly WalletAccount[]): string {
  return 'vinted-wallets:' + JSON.stringify(accounts.map((item) => item.connectionId).sort());
}

/** `null` bei einem Lesefehler. */
export async function readVintedWalletBalances(
  client: SupabaseService['client'],
  accounts: readonly WalletAccount[],
): Promise<readonly VintedWalletBalance[] | null> {
  const { data, error } = await client.rpc('marketplace_read_wallet_balances', {
    p_workspace_ids: [...new Set(accounts.map(({ workspaceId }) => workspaceId))],
    p_connection_ids: accounts.map(({ connectionId }) => connectionId),
  });
  return error || !Array.isArray(data)
    ? null
    : data
        .map(parseVintedWalletBalanceRow)
        .filter((balance): balance is VintedWalletBalance => balance !== null);
}

/**
 * Gespeicherte Vinted-Geldbeutelstände aller sichtbaren Konten. Liest nur aus Flipbase,
 * nie direkt bei Vinted; neue Stände kommen mit jedem Kontoabgleich.
 */
@Injectable()
export class VintedWalletBalanceStore {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly client = inject(SupabaseService).client;
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly rows = signal<readonly VintedWalletBalance[]>([]);
  private revision = 0;
  private readonly loadKey = computed(() =>
    JSON.stringify([
      this.accounts.canManage(),
      this.accounts
        .connections()
        .map(({ workspaceId, connectionId, lastSyncedAt }) => [
          workspaceId,
          connectionId,
          lastSyncedAt,
        ])
        .sort(),
    ]),
  );

  /** Nur Stände von Konten, die gerade angezeigt werden. */
  readonly balances = computed(() => {
    const visible = new Set(
      (this.accounts.canManage() ? this.accounts.connections() : []).map(
        ({ connectionId }) => connectionId,
      ),
    );
    return new Map(
      this.rows()
        .filter(({ connectionId }) => visible.has(connectionId))
        .map((balance) => [balance.connectionId, balance]),
    );
  });
  /** Summen erst ab zwei Konten mit Stand; bei einem Konto wäre sie eine Wiederholung. */
  readonly totals = computed(() => {
    const balances = [...this.balances().values()];
    return balances.length > 1 ? vintedWalletTotals(balances) : [];
  });

  /** Konten, bei denen der Knopf Vinteds Auszahlseite in der Cloud-Sitzung öffnen darf. */
  readonly payoutConnectionIds = computed(() => {
    const balances = this.balances();
    return new Set(
      this.accounts
        .connections()
        .filter(({ connectionId, executionMode, status }) => {
          const balance = balances.get(connectionId);
          return (
            executionMode === 'cloud' &&
            status === 'connected' &&
            !!balance?.payoutAllowed &&
            balance.availableCents > 0
          );
        })
        .map(({ connectionId }) => connectionId),
    );
  });

  constructor() {
    effect((onCleanup) => {
      this.loadKey();
      const revision = ++this.revision;
      onCleanup(() => {
        this.revision++;
      });
      untracked(() => void this.load(revision));
    });
  }

  balanceFor(connectionId: string): VintedWalletBalance | null {
    return this.balances().get(connectionId) ?? null;
  }

  canPayout(connectionId: string): boolean {
    return this.payoutConnectionIds().has(connectionId);
  }

  private async load(revision: number): Promise<void> {
    const connections = this.accounts.canManage() ? this.accounts.connections() : [];
    if (!connections.length) {
      this.rows.set([]);
      return;
    }
    const key = vintedWalletBalancesKey(connections);
    const known = this.lastKnown.read<readonly VintedWalletBalance[]>(key);
    if (known) this.rows.set(known);
    const context = this.lastKnown.currentContext();
    const balances = await readVintedWalletBalances(this.client, connections);
    // Ein Lesefehler lässt die zuletzt gezeigten Beträge stehen, statt sie zu leeren.
    if (revision !== this.revision || !balances) return;
    this.lastKnown.store(key, balances, context);
    this.rows.set(balances);
  }
}
