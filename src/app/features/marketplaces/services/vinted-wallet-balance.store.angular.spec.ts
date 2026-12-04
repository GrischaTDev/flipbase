import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { SupabaseService } from '../../../core/services/supabase.service';
import { parseVintedWalletBalanceRow, vintedWalletTotals } from '../models/vinted-wallet-balance';
import { createMarketplaceFixtures } from '../testing/marketplace-fixtures';
import { MarketplaceAccountStore } from './marketplace-account.store';
import { VintedWalletBalanceStore } from './vinted-wallet-balance.store';

const fixtures = createMarketplaceFixtures();
const connections = signal(fixtures.connections);
const canManage = signal(true);
const row = (connectionId: string, available: number, pending: number, currency = 'EUR') => ({
  connection_id: connectionId,
  available_cents: available,
  pending_cents: pending,
  currency,
  has_bank_account: true,
  observed_at: '2026-12-04T10:00:00.000Z',
});
let response: { data: unknown; error: unknown };
const calls: { table: string; filters: [string, unknown][] }[] = [];
const client = {
  from: (table: string) => {
    const call = { table, filters: [] as [string, unknown][] };
    calls.push(call);
    const builder = {
      select: () => builder,
      in: (column: string, values: unknown) => {
        call.filters.push([column, values]);
        return builder;
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(response).then(resolve),
    };
    return builder;
  },
};
let store: VintedWalletBalanceStore;
async function settle() {
  for (let pass = 0; pass < 3; pass++) {
    TestBed.tick();
    for (let step = 0; step < 8; step++) await Promise.resolve();
  }
}
beforeEach(() => {
  TestBed.resetTestingModule();
  calls.length = 0;
  connections.set(fixtures.connections);
  canManage.set(true);
  response = {
    data: [row('fixture-account-a', 1250, 11500), row('fixture-account-b', 0, 4999)],
    error: null,
  };
  TestBed.configureTestingModule({
    providers: [
      VintedWalletBalanceStore,
      { provide: MarketplaceAccountStore, useValue: { connections, canManage } },
      { provide: SupabaseService, useValue: { client } },
    ],
  });
  store = TestBed.inject(VintedWalletBalanceStore);
});

describe('Vinted-Geldbeutel', () => {
  it('liest alle Konten mit einer Abfrage und summiert je Währung', async () => {
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.table).toBe('marketplace_wallet_balances');
    expect(calls[0]?.filters).toEqual([
      ['workspace_id', ['fixture-workspace']],
      ['connection_id', ['fixture-account-a', 'fixture-account-b']],
    ]);
    expect(store.balanceFor('fixture-account-a')?.availableCents).toBe(1250);
    expect(store.totals()).toEqual([
      { currency: 'EUR', availableCents: 1250, pendingCents: 16499 },
    ]);
  });

  it('zeigt bei nur einem Konto mit Stand keine Summe', async () => {
    response = { data: [row('fixture-account-a', 1250, 11500)], error: null };
    await settle();
    expect(store.totals()).toEqual([]);
  });

  it('behält bei einem Lesefehler den letzten Stand und lädt nach einem Abgleich neu', async () => {
    await settle();
    response = { data: null, error: { message: 'kaputt' } };
    connections.set(
      fixtures.connections.map((account) => ({ ...account, lastSyncedAt: '2026-12-04T11:00:00Z' })),
    );
    await settle();
    expect(calls).toHaveLength(2);
    expect(store.balanceFor('fixture-account-a')?.pendingCents).toBe(11500);
  });

  it('bietet Auszahlen nur für verbundene Cloudkonten mit Guthaben und Bankkonto an', async () => {
    await settle();
    expect(store.canPayout('fixture-account-a')).toBe(true);
    expect(store.canPayout('fixture-account-b')).toBe(false);
    connections.set(
      fixtures.connections.map((account) =>
        account.connectionId === 'fixture-account-a'
          ? { ...account, executionMode: 'local' as const }
          : account,
      ),
    );
    await settle();
    expect(store.canPayout('fixture-account-a')).toBe(false);
    response = {
      data: [{ ...row('fixture-account-a', 1250, 0), has_bank_account: false }],
      error: null,
    };
    connections.set(
      fixtures.connections.map((account) => ({ ...account, lastSyncedAt: '2026-12-04T12:00:00Z' })),
    );
    await settle();
    expect(store.canPayout('fixture-account-a')).toBe(false);
  });

  it('zeigt ohne Verwaltungsrecht nichts und fragt nichts ab', async () => {
    canManage.set(false);
    await settle();
    expect(calls).toHaveLength(0);
    expect(store.balances().size).toBe(0);
  });
});

describe('Geldbeutelzeilen', () => {
  it('verwirft unvollständige Zeilen und rechnet Währungen getrennt', () => {
    expect(parseVintedWalletBalanceRow({ ...row('a', 1, 2), available_cents: 1.5 })).toBeNull();
    expect(parseVintedWalletBalanceRow({ ...row('a', 1, 2), currency: 'eur' })).toBeNull();
    expect(parseVintedWalletBalanceRow(row('a', 1, 2))?.pendingCents).toBe(2);
    const totals = vintedWalletTotals(
      [row('a', 100, 0), row('b', 50, 5, 'PLN'), row('c', 1, 1)].map((value) =>
        parseVintedWalletBalanceRow(value)!,
      ),
    );
    expect(totals).toEqual([
      { currency: 'EUR', availableCents: 101, pendingCents: 1 },
      { currency: 'PLN', availableCents: 50, pendingCents: 5 },
    ]);
  });
});
