import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knownConversations } from './messaging-conversation-fixture.ts';
import { isVintedAccountBanState, parseVintedAccountBan } from '../src/vinted-account-ban.ts';
import { readVintedAccountImport, importPage } from './vinted-account-import-fixture.ts';

test('parseVintedAccountBan und isVintedAccountBanState erkennen Sperren und Entwarnungen sicher', () => {
  assert.deepEqual(
    parseVintedAccountBan({ user: { id: 123, is_account_banned: true, account_ban_date: null } }),
    {
      banned: true,
      banDate: null,
      signal: {
        source: 'profile',
        is_account_banned: true,
        account_ban_date: null,
        account_status: null,
        soft_restricted_by_terms: null,
      },
    },
  );
  assert.deepEqual(
    parseVintedAccountBan({
      user: { id: 123, is_account_banned: true, account_ban_date: '2026-12-20T12:00:00Z' },
    }),
    {
      banned: true,
      banDate: '2026-12-20T12:00:00.000Z',
      signal: {
        source: 'profile',
        is_account_banned: true,
        account_ban_date: '2026-12-20T12:00:00Z',
        account_status: null,
        soft_restricted_by_terms: null,
      },
    },
  );
  assert.deepEqual(
    parseVintedAccountBan({
      user: { id: 123, is_account_banned: false, account_ban_date: '2026-12-20T12:00:00Z' },
    }),
    { banned: false, banDate: null },
  );
  assert.equal(parseVintedAccountBan({ user: { id: 123 } }), null);
  assert.equal(isVintedAccountBanState({ banned: true, banDate: null }), true);
  assert.equal(
    isVintedAccountBanState({ banned: true, banDate: '2026-12-20T12:00:00.000Z' }),
    true,
  );
  assert.equal(
    isVintedAccountBanState({ banned: false, banDate: '2026-12-20T12:00:00.000Z' }),
    false,
  );
  assert.equal(isVintedAccountBanState({ banned: true, banDate: null, extra: 1 }), false);
});

test('parseVintedAccountBan liest befristete Einschränkungen mit Ablaufdatum', () => {
  const profile = (actionRestriction: unknown) => ({
    user: {
      id: 123,
      is_account_banned: false,
      account_ban_date: null,
      account_status: 0,
      soft_restricted_by_terms: false,
      action_restriction: actionRestriction,
    },
  });
  // Gemessen am 17.12.2026 bei einer 5-Tage-Sperre.
  const temporary = parseVintedAccountBan(profile({ action: 6, expiration_date: '2026-12-22' }));
  assert.deepEqual(temporary, {
    banned: true,
    banDate: '2026-12-22T00:00:00.000Z',
    signal: {
      source: 'profile',
      is_account_banned: false,
      account_ban_date: null,
      account_status: 0,
      soft_restricted_by_terms: false,
      'action_restriction.action': 6,
      'action_restriction.expiration_date': '2026-12-22',
    },
  });
  assert.equal(isVintedAccountBanState(temporary), true);
  // Ohne lesbares Ende keine Sperre (würde sonst wie eine dauerhafte die Automatik anhalten),
  // aber ein Eintrag für die Codeliste.
  const withoutEnd = parseVintedAccountBan(profile({ action: 9 }));
  assert.equal(withoutEnd?.banned, false);
  assert.equal(withoutEnd?.banDate, null);
  assert.equal(withoutEnd?.signal?.['action_restriction.action'], 9);
  // Unauffällige Konten liefern kein Rohsignal.
  assert.deepEqual(parseVintedAccountBan(profile(null)), { banned: false, banDate: null });
  assert.equal(
    isVintedAccountBanState({ banned: true, banDate: null, signal: { source: 'other' } }),
    false,
  );
  assert.equal(
    isVintedAccountBanState({
      banned: true,
      banDate: null,
      signal: { source: 'profile', nested: { value: 1 } },
    }),
    false,
  );
  assert.equal(
    isVintedAccountBanState({
      banned: true,
      banDate: null,
      signal: { source: 'profile', note: 'x'.repeat(201) },
    }),
    false,
  );
});

test('gesperrtes Vinted-Konto überspringt Kleiderschrank und Bewertungen, liest aber Postfach und Geldbeutel weiter', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path === '/api/v2/users/current') {
        return {
          user: {
            id: 123,
            login: 'wiehenvintage',
            is_account_banned: true,
            account_ban_date: null,
            item_count: 0,
          },
        };
      }
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        return {
          conversations: [{ id: 51, updated_at: '2026-12-06T12:00:00Z', unread: true }],
          pagination: { total_pages: 1 },
        };
      }
      if (path === '/api/v2/wallet/invoices/current') {
        return {
          balance: { amount: '12.50', currency_code: 'EUR' },
          pending_balance: { amount: '40.00', currency_code: 'EUR' },
          has_bank_account: true,
        };
      }
      if (path.includes('/wardrobe/') || path.includes('/feedbacks')) {
        return { flipbaseRequestFailure: 'forbidden' };
      }
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([51]),
  );
  assert.deepEqual(snapshot.accountBan, {
    banned: true,
    banDate: null,
    signal: {
      source: 'profile',
      is_account_banned: true,
      account_ban_date: null,
      account_status: null,
      soft_restricted_by_terms: null,
    },
  });
  assert.ok(!paths.some((path) => path.includes('/wardrobe/')));
  assert.ok(!paths.some((path) => path.includes('/feedbacks')));
  assert.ok(paths.some((path) => path.startsWith('https://api.vinted.de/messaging/main/inbox')));
  assert.ok(paths.includes('/api/v2/wallet/invoices/current'));
  assert.deepEqual(snapshot.areas.publications, { status: 'partial' });
  assert.deepEqual(snapshot.areas.feedback, { status: 'partial' });
  assert.deepEqual(snapshot.areas.conversations, { status: 'complete' });
  assert.equal(snapshot.wallet?.availableCents, 1250);
  assert.equal(snapshot.wallet?.pendingCents, 4000);
});

test('entsperrtes Vinted-Konto meldet banned: false für die automatische Freigabe', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path === '/api/v2/users/current') {
        return {
          user: { id: 123, login: 'wiehenvintage', is_account_banned: false },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.accountBan, { banned: false, banDate: null });
});

test('gesperrtes Konto mit ungelesener Vinted-Sperrnachricht (portal_message ohne read_by_current_user: false) speichert Sperre und Nachricht bereits beim ersten Abruf', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path === '/api/v2/users/current') {
        return {
          user: {
            id: 123,
            login: 'maikevintage',
            is_account_banned: true,
            account_ban_date: null,
          },
        };
      }
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        return {
          conversations: [
            {
              id: 501966373417,
              updated_at: '2026-12-07T03:31:17Z',
              unread: true,
              opposite_user: { id: 11872585, login: 'Vinted' },
              description: 'Wir haben deinen Account dauerhaft von Vinted gesperrt.',
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path === 'conversation:501966373417') {
        return {
          conversation: {
            id: 501966373417,
            opposite_user: { id: 11872585, login: 'Vinted' },
            read_by_current_user: true,
            messages: [
              {
                entity_type: 'portal_message',
                created_at_ts: '2026-12-07T03:31:17Z',
                entity: {
                  id: 77361716389,
                  body: 'Wir haben deinen Account dauerhaft von Vinted gesperrt.',
                },
              },
            ],
          },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.accountBan, {
    banned: true,
    banDate: null,
    signal: {
      source: 'profile',
      is_account_banned: true,
      account_ban_date: null,
      account_status: null,
      soft_restricted_by_terms: null,
    },
  });
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.ok(
    snapshot.entries.some(
      (entry) => entry.kind === 'message' && entry.parentExternalId === '501966373417',
    ),
  );
});

test('gesperrtes Konto verwirft die Kontosperre auch dann nicht, wenn die Unread-Gegenprüfung umschlägt, und fasst weitere ungelesene Chats nicht an', async () => {
  const detailPaths: string[] = [];
  let inboxReads = 0;
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path === '/api/v2/users/current') {
        return {
          user: {
            id: 123,
            login: 'maikevintage',
            is_account_banned: true,
            account_ban_date: null,
          },
        };
      }
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        inboxReads++;
        return {
          conversations: [
            {
              id: 501,
              updated_at: '2026-12-07T03:31:17Z',
              unread: inboxReads === 1,
              opposite_user: { id: 11872585, login: 'Vinted' },
            },
            {
              id: 502,
              updated_at: '2026-12-07T03:30:00Z',
              unread: true,
              opposite_user: { id: 99, login: 'buyer' },
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path.startsWith('conversation:')) {
        detailPaths.push(path);
        const id = Number(path.split(':').at(-1));
        return {
          conversation: {
            id,
            opposite_user: { id: id === 501 ? 11872585 : 99 },
            read_by_current_user: false,
            messages: [],
          },
        };
      }
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([501, 502]),
  );
  assert.deepEqual(snapshot.accountBan, {
    banned: true,
    banDate: null,
    signal: {
      source: 'profile',
      is_account_banned: true,
      account_ban_date: null,
      account_status: null,
      soft_restricted_by_terms: null,
    },
  });
  assert.equal(snapshot.areas.messages.failure, 'invalid_response');
  assert.deepEqual(detailPaths, ['conversation:501']);
});
