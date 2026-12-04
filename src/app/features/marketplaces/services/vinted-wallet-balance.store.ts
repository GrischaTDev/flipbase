import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  parseVintedWalletBalanceRow,
  vintedWalletTotals,
  type VintedWalletBalance,
} from '../models/vinted-wallet-balance';
import { MarketplaceAccountStore } from './marketplace-account.store';

/**
 * Gespeicherte Vinted-Geldbeutelstände aller sichtbaren Konten. Liest nur aus Flipbase,
 * nie direkt bei Vinted; neue Stände kommen mit jedem Kontoabgleich.
 */
@Injectable()
export class VintedWalletBalanceStore {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly client = inject(SupabaseService).client;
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
            !!balance?.hasBankAccount &&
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
    const workspaceIds = [...new Set(connections.map(({ workspaceId }) => workspaceId))];
    if (!workspaceIds.length) {
      this.rows.set([]);
      return;
    }
    const { data, error } = await this.client
      .from('marketplace_wallet_balances')
      .select('connection_id,available_cents,pending_cents,currency,has_bank_account,observed_at')
      .in('workspace_id', workspaceIds)
      .in(
        'connection_id',
        connections.map(({ connectionId }) => connectionId),
      );
    if (revision !== this.revision) return;
    // Ein Lesefehler lässt die zuletzt gezeigten Beträge stehen, statt sie zu leeren.
    if (error || !Array.isArray(data)) return;
    this.rows.set(
      data
        .map(parseVintedWalletBalanceRow)
        .filter((balance): balance is VintedWalletBalance => balance !== null),
    );
  }
}
