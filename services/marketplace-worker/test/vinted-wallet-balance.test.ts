import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { readVintedAccountImport } from '../src/vinted-account-import.ts';
import {
  isVintedWalletBalance,
  parseVintedWalletBalance,
  vintedWalletBalancePath,
} from '../src/vinted-wallet-balance.ts';

const observedAt = '2026-12-04T10:00:00.000Z';

function walletResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    balance: { amount: '12.5', currency_code: 'EUR' },
    pending_balance: { amount: '115.0', currency_code: 'EUR' },
    previous_balance: { amount: '0.0', currency_code: 'EUR' },
    has_bank_account: true,
    sca_required: false,
    reference: 'FR-1-1',
    history: [{ id: 1 }],
    invoice_lines: [{ id: 2 }],
    ...overrides,
  };
}

test('wallet amounts become exact cents and only the needed fields remain', () => {
  assert.deepEqual(parseVintedWalletBalance(walletResponse(), observedAt), {
    availableCents: 1250,
    pendingCents: 11500,
    currency: 'EUR',
    hasBankAccount: true,
    observedAt,
  });
  assert.equal(
    parseVintedWalletBalance(
      walletResponse({ balance: { amount: '0.1', currency_code: 'EUR' } }),
      observedAt,
    )?.availableCents,
    10,
  );
  assert.equal(
    parseVintedWalletBalance(
      walletResponse({ balance: { amount: 19.99, currency_code: 'EUR' } }),
      observedAt,
    )?.availableCents,
    1999,
  );
  assert.equal(
    parseVintedWalletBalance(
      walletResponse({ balance: { amount: '0.0', currency_code: 'EUR' } }),
      observedAt,
    )?.availableCents,
    0,
  );
});

test('unknown wallet formats are rejected instead of guessed', () => {
  for (const overrides of [
    { balance: { amount: '-1.00', currency_code: 'EUR' } },
    { balance: { amount: '1.005', currency_code: 'EUR' } },
    { balance: { amount: '1,50', currency_code: 'EUR' } },
    { balance: { amount: '1.50', currency_code: 'eur' } },
    { balance: { amount: '1.50' } },
    { pending_balance: { amount: '1.00', currency_code: 'PLN' } },
    { pending_balance: null },
    { has_bank_account: 'true' },
  ])
    assert.equal(parseVintedWalletBalance(walletResponse(overrides), observedAt), null);
  assert.equal(parseVintedWalletBalance(null, observedAt), null);
  assert.equal(parseVintedWalletBalance(walletResponse(), 'kein Datum'), null);
});

test('wallet checks at process boundaries reject extra or invalid fields', () => {
  const wallet = parseVintedWalletBalance(walletResponse(), observedAt);
  assert.equal(isVintedWalletBalance(wallet), true);
  assert.equal(isVintedWalletBalance({ ...wallet, reference: 'FR-1-1' }), false);
  assert.equal(isVintedWalletBalance({ ...wallet, availableCents: 1.5 }), false);
  assert.equal(isVintedWalletBalance({ ...wallet, pendingCents: -1 }), false);
  assert.equal(isVintedWalletBalance({ ...wallet, currency: 'Euro' }), false);
});

function importPage(wallet: () => unknown, paths: string[] = []): Page {
  return {
    url: () => 'https://www.vinted.de/',
    evaluate: async (_script: unknown, path: string) => {
      paths.push(path);
      if (path === vintedWalletBalancePath) return wallet();
      return path.includes('/users/current')
        ? { user: { id: 123, login: 'testkonto' } }
        : { items: [], conversations: [], user_feedbacks: [], pagination: { total_pages: 1 } };
    },
  } as unknown as Page;
}

test('the account sync reads the wallet last and carries it beside the source areas', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage(() => walletResponse(), paths),
    async () => undefined,
  );
  assert.equal(paths.at(-1), vintedWalletBalancePath);
  assert.equal(snapshot.wallet?.availableCents, 1250);
  assert.equal(snapshot.wallet?.pendingCents, 11500);
  assert.equal(snapshot.wallet?.observedAt, snapshot.observedAt);
  assert.deepEqual(Object.keys(snapshot.areas).sort(), [
    'conversations',
    'feedback',
    'messages',
    'profile',
    'publications',
    'sales',
  ]);
  assert.equal(JSON.stringify(snapshot).includes('FR-1-1'), false);
});

test('a refused wallet read never fails, blocks or pauses the account sync', async () => {
  for (const failure of ['unauthorized', 'forbidden', 'rate_limited', 'invalid_response']) {
    const snapshot = await readVintedAccountImport(
      importPage(() => ({ flipbaseRequestFailure: failure })),
      async () => undefined,
    );
    assert.equal(snapshot.wallet, undefined);
    for (const area of Object.values(snapshot.areas)) assert.notEqual(area.status, 'failed');
    assert.equal(snapshot.sourceReadFailures, undefined);
  }
  const thrown = await readVintedAccountImport(
    importPage(() => {
      throw new Error('Execution context was destroyed');
    }),
    async () => undefined,
  );
  assert.equal(thrown.wallet, undefined);
});

test('a targeted conversation read does not touch the wallet', async () => {
  const paths: string[] = [];
  const page = importPage(() => walletResponse(), paths);
  await readVintedAccountImport(page, async () => undefined, undefined, [], {
    externalId: '700',
    accountId: '123',
  }).catch(() => undefined);
  assert.equal(paths.includes(vintedWalletBalancePath), false);
});
